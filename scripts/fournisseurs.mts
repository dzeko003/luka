/**
 * Vérification des fournisseurs d'IA : `npm run fournisseurs`.
 *
 * Lit les fournisseurs de .env.local (LLM_*, LLM_2_* … LLM_20_*), vérifie chaque clé et teste le modèle sur une
 * petite extraction. Pour une entrée sans modèle (LLM_n_MODEL absent), il liste les modèles du fournisseur, les
 * essaie, retient le meilleur et l'écrit dans .env.local. Les clés ne sont jamais affichées.
 *
 *   npm run fournisseurs                  vérifie tout et complète les modèles manquants
 *   npm run fournisseurs -- --serveur     affiche aussi la commande qui recopie ces lignes sur le serveur
 */
import { readFileSync, writeFileSync } from "node:fs";

const FILE = ".env.local";
const showServer = process.argv.includes("--serveur");

type Entry = {
  n: number;
  prefix: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  ownKeyLine: boolean;
};

const text = readFileSync(FILE, "utf8");
const env = new Map<string, string>();
for (const line of text.split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
  if (m) env.set(m[1], m[2].trim().replace(/^["']|["']$/g, ""));
}

// Même règle que src/lib/config.ts : une entrée reprend l'adresse et la clé de la précédente, sauf nouvelle adresse
const entries: Entry[] = [];
let baseUrl = "https://api.groq.com/openai/v1";
let apiKey = "";
for (let n = 1; n <= 20; n++) {
  const prefix = n === 1 ? "LLM_" : `LLM_${n}_`;
  const ownUrl = env.get(`${prefix}BASE_URL`);
  const ownKey = env.get(`${prefix}API_KEY`);
  apiKey = ownKey || (ownUrl && ownUrl !== baseUrl ? "" : apiKey);
  baseUrl = ownUrl || baseUrl;
  const declared = [...env.keys()].some(
    (k) => k.startsWith(prefix) && (n > 1 || !/^LLM_\d/.test(k)),
  );
  if (!declared) continue;
  entries.push({
    n,
    prefix,
    baseUrl: baseUrl.replace(/\/$/, ""),
    apiKey,
    model: env.get(`${prefix}MODEL`) ?? "",
    ownKeyLine: !!ownKey,
  });
}

const secrets = entries.map((e) => e.apiKey).filter((k) => k.length > 6);
const hide = (s: string) =>
  secrets.reduce((acc, k) => acc.split(k).join("***"), s);
const host = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

/** Petite extraction réaliste : le modèle doit retrouver les banques dans un texte et répondre en JSON. */
const PAGE =
  "Le secteur bancaire du Congo-Brazzaville compte plusieurs établissements. BGFI Bank Congo, filiale du groupe " +
  "gabonais, est leader. LCB Bank (La Congolaise de Banque) est contrôlée par la BMCE. On trouve aussi Ecobank " +
  "Congo et UBA Congo. Le marché Total de Bacongo n'est pas une banque.";
const PROMPT = `Extrais les banques citées dans ce texte. Réponds uniquement en JSON : {"banques": ["nom", …]}.\n\n${PAGE}`;

type Test = { ok: boolean; ms: number; detail: string; json: boolean };

async function tryModel(e: Entry, model: string): Promise<Test> {
  for (const json of [true, false]) {
    const t0 = Date.now();
    try {
      const res = await fetch(`${e.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${e.apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: PROMPT }],
          temperature: 0.1,
          max_tokens: 1500,
          ...(json ? { response_format: { type: "json_object" } } : {}),
        }),
        signal: AbortSignal.timeout(60_000),
      });
      const ms = Date.now() - t0;
      const body = await res.text();
      if (res.status === 400 && json && /response_format|json/i.test(body))
        continue;
      if (!res.ok) {
        let msg = body;
        try {
          const j = JSON.parse(body);
          msg = (Array.isArray(j) ? j[0] : j)?.error?.message ?? body;
        } catch {
          /* texte brut */
        }
        return {
          ok: false,
          ms,
          json,
          detail: `${res.status} ${hide(String(msg)).replace(/\s+/g, " ").slice(0, 140)}`,
        };
      }
      const content: string =
        JSON.parse(body).choices?.[0]?.message?.content ?? "";
      const found =
        /BGFI/i.test(content) &&
        /LCB|Congolaise de Banque/i.test(content) &&
        !/march[ée] Total/i.test(content.replace(/n'est pas.*/i, ""));
      return {
        ok: found,
        ms,
        json,
        detail: found
          ? "extraction correcte"
          : `réponse incomplète : ${content.replace(/\s+/g, " ").slice(0, 100)}`,
      };
    } catch (err) {
      return {
        ok: false,
        ms: Date.now() - t0,
        json,
        detail: hide((err as Error).message).slice(0, 140),
      };
    }
  }
  return { ok: false, ms: 0, json: false, detail: "format JSON refusé" };
}

async function listModels(
  e: Entry,
): Promise<{ ids: string[]; error?: string }> {
  try {
    const res = await fetch(`${e.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${e.apiKey}` },
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.text();
    if (!res.ok)
      return {
        ids: [],
        error: `${res.status} ${hide(body).replace(/\s+/g, " ").slice(0, 140)}`,
      };
    const j = JSON.parse(body);
    const list: { id?: string; name?: string }[] =
      j.data ?? j.models ?? (Array.isArray(j) ? j : []);
    return {
      ids: list
        .map((m) => String(m.id ?? m.name ?? "").replace(/^models\//, ""))
        .filter(Boolean),
    };
  } catch (err) {
    return { ids: [], error: hide((err as Error).message) };
  }
}

/** Modèles de conversation seulement, les plus prometteurs pour l'extraction en premier. */
const EXCLUDE =
  /embed|tts|whisper|audio|speech|transcri|image|imagen|veo|vision|guard|moderation|safeguard|rerank|orpheus|prompt-guard|aqa|live|native|computer-use|robotics|search|deep-research|thinking|nano|banana/i;
const PREFER = [
  /gpt-oss-120b/i,
  /gemini-[\d.]+-flash$/i,
  /gemini-[\d.]+-flash(?!-lite)/i,
  /llama-?3\.3-70b|llama-4-maverick|70b/i,
  /qwen.*(235b|32b|27b)/i,
  /mistral-(large|medium)/i,
  /deepseek-(v3|chat)/i,
  /gemma-3-27b/i,
  /flash-lite/i,
  /gpt-oss-20b/i,
];
const rank = (id: string) => {
  const i = PREFER.findIndex((r) => r.test(id));
  // Les versions d'essai disparaissent sans prévenir (gemini-2.5-flash déjà retiré aux nouveaux comptes) : stables d'abord
  const unstable = /preview|exp|beta|latest/i.test(id) ? PREFER.length + 1 : 0;
  return (i < 0 ? PREFER.length : i) + unstable;
};
/** Numéro de version dans le nom (gemini-3.8-flash → 3.8) : à rang égal, le plus récent d'abord. */
const version = (id: string) => Number(id.match(/(\d+(?:\.\d+)?)/)?.[1] ?? 0);
const byPromise = (a: string, b: string) =>
  rank(a) - rank(b) || version(b) - version(a);
/** Au-delà, une extraction ralentit trop les collectes (une collecte en fait plusieurs). */
const SLOW_MS = 20_000;

const lines: string[] = [];
const changes: { prefix: string; model: string }[] = [];

console.log(`\nFournisseurs déclarés dans ${FILE} : ${entries.length}\n`);
for (const e of entries) {
  const label = `[${e.n}] ${host(e.baseUrl)}`;
  if (!e.apiKey) {
    console.log(`${label} : pas de clé (${e.prefix}API_KEY) — ignoré par Luka`);
    continue;
  }
  if (e.model) {
    const t = await tryModel(e, e.model);
    console.log(
      `${label} · ${e.model} : ${t.ok ? "OK" : "ÉCHEC"} — ${t.detail} (${(t.ms / 1000).toFixed(1)} s)`,
    );
    continue;
  }
  const { ids, error } = await listModels(e);
  if (error) {
    console.log(`${label} : clé refusée ou adresse incorrecte — ${error}`);
    continue;
  }
  const candidates = [...new Set(ids)]
    .filter((id) => !EXCLUDE.test(id))
    .sort(byPromise)
    .slice(0, 8);
  console.log(
    `${label} : clé valide, ${ids.length} modèle(s). Essai de : ${candidates.join(", ") || "aucun"}`,
  );
  // Tous les candidats sont essayés : on garde le plus prometteur parmi ceux qui réussissent assez vite
  const passed: { id: string; ms: number }[] = [];
  for (const id of candidates) {
    const t = await tryModel(e, id);
    console.log(
      `    ${t.ok ? "✓" : "✗"} ${id} — ${t.detail} (${(t.ms / 1000).toFixed(1)} s)`,
    );
    if (t.ok) passed.push({ id, ms: t.ms });
  }
  passed.sort(
    (a, b) =>
      Number(a.ms > SLOW_MS) - Number(b.ms > SLOW_MS) || byPromise(a.id, b.id),
  );
  const chosen = passed[0]?.id ?? null;
  if (chosen) {
    changes.push({ prefix: e.prefix, model: chosen });
    console.log(`    → retenu : ${chosen}`);
  } else
    console.log(
      "    → aucun modèle ne réussit l'extraction : entrée laissée sans modèle (ignorée par Luka)",
    );
}

// Écrit les modèles retenus juste après la dernière ligne de leur entrée
if (changes.length) {
  const out = text.split("\n");
  for (const { prefix, model } of changes) {
    let last = -1;
    out.forEach((l, i) => {
      if (l.startsWith(prefix) && (prefix !== "LLM_" || !/^LLM_\d/.test(l)))
        last = i;
    });
    out.splice(last + 1, 0, `${prefix}MODEL=${model}`);
  }
  writeFileSync(FILE, out.join("\n"));
  console.log(
    `\n${FILE} mis à jour : ${changes.map((c) => `${c.prefix}MODEL=${c.model}`).join(", ")}`,
  );
}

if (showServer) {
  const names = entries.filter((e) => e.n > 1).map((e) => e.prefix);
  if (names.length) {
    const pattern = names.map((p) => `^${p}`).join("|");
    lines.push(
      `grep -E '${pattern}' ${FILE} | ssh <serveur> 'f=~/luka/.env; grep -vE "${pattern}" $f > $f.tmp; cat >> $f.tmp; cat $f.tmp > $f; rm $f.tmp; cd ~/luka && docker compose up -d'`,
    );
    console.log(
      "\nPour recopier les fournisseurs de secours sur le serveur (les clés passent du fichier au serveur sans s'afficher) :",
    );
    for (const l of lines) console.log(l);
  }
}
console.log("");
