import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { publicDatasetsPerDay, tierLimits } from "./config";
import { fileSlug } from "./csv-export";
import type { ColumnDef } from "@/db/schema";
import { DEMANDES_PUBLIQUES, isTheme, type Theme } from "./demandes-publiques";
import { recordCollecteStart } from "./quotas";
import { suggestColumns } from "./suggest";

/**
 * Jeux de données publics. La liste de src/lib/demandes-publiques.ts est lancée peu à peu, une collecte à la fois
 * (10 par jour par défaut), au nom d'un compte « Luka » qui ne peut pas se connecter (aucun mot de passe). Une
 * collecte terminée attend la relecture de l'administrateur ; publiée, elle se télécharge en CSV depuis Explorer.
 * Formule gratuite : aucune source payante, et rien de Google Maps.
 */

export const SYSTEM_USER = { id: "luka-jeux-de-donnees", name: "Luka", email: "jeux-de-donnees@luka.invalid" };
/** Adresse réservée (.invalid) : aucun e-mail n'y est envoyé. */
export const isSystemEmail = (email: string) => email.endsWith("@luka.invalid");

const d = schema.publicDatasets;
const RETRY_MS = 60 * 60_000;

let seeded = false;

/** Crée le compte « Luka » et les demandes de la liste qui manquent ; une demande pas encore lancée suit son texte. */
async function ensureSeeded() {
  if (seeded) return;
  await db.insert(schema.user).values({ ...SYSTEM_USER, emailVerified: true, shareData: false }).onConflictDoNothing();
  const list = DEMANDES_PUBLIQUES.map(({ request, theme }, i) => ({ position: i + 1, request, theme }));
  if (list.length) {
    await db
      .insert(d)
      .values(list)
      .onConflictDoUpdate({ target: d.position, set: { request: sql`excluded.request` }, setWhere: isNull(d.collecteId) });
    // Le thème suit toujours la liste, même pour une demande déjà lancée
    await db.execute(sql`update public_datasets p set theme = v.theme from (values ${sql.join(
      list.map((x) => sql`(${x.position}::int, ${x.theme})`),
      sql`, `,
    )}) as v(position, theme) where p.position = v.position and p.theme is distinct from v.theme`);
  }
  seeded = true;
}

/**
 * Lance la demande suivante si aucune collecte du compte « Luka » n'est en cours et que le quota du jour n'est pas
 * atteint. Appelé chaque minute par le travailleur : les collectes s'enchaînent sans se chevaucher.
 */
export async function queuePublicDatasets() {
  if (publicDatasetsPerDay <= 0 || launching) return null;
  launching = true;
  try {
    return await launchNext();
  } finally {
    launching = false;
  }
}

/** Un lancement à la fois par processus : la préparation précédente peut encore attendre l'IA. */
let launching = false;

async function launchNext() {
  await ensureSeeded();
  const c = schema.collectes;
  const [[busy], [today]] = await Promise.all([
    db.select({ n: count() }).from(c).where(and(eq(c.userId, SYSTEM_USER.id), inArray(c.status, ["pending", "running"]))),
    db.select({ n: count() }).from(d).where(gte(d.launchedAt, sql`date_trunc('day', now())`)),
  ]);
  if (busy.n > 0 || today.n >= publicDatasetsPerDay) return null;

  // Réservée avant le lancement : deux travailleurs ne lancent pas la même demande
  const next = sql`(select position from public_datasets where collecte_id is null
    and (tried_at is null or tried_at < now() - make_interval(secs => ${RETRY_MS / 1000})) order by position limit 1 for update skip locked)`;
  const [claimed] = await db.update(d).set({ triedAt: new Date() }).where(sql`${d.position} = ${next}`).returning();
  if (!claimed) return null;

  try {
    const { title, columns } = await suggestColumns(SYSTEM_USER.id, claimed.request);
    if (!columns.length) throw new Error("aucune colonne proposée");
    const maxRows = tierLimits("free").maxRows;
    const [created] = await db
      .insert(c)
      .values({ userId: SYSTEM_USER.id, title: (title || claimed.request).slice(0, 120), request: claimed.request, columns, maxRows, tier: "free", shareData: false })
      .returning({ id: c.id });
    await recordCollecteStart(SYSTEM_USER.id, "collecte");
    await db.update(d).set({ collecteId: created.id, launchedAt: new Date(), error: null }).where(eq(d.position, claimed.position));
    console.log(`[jeux de données] n° ${claimed.position} lancé : ${claimed.request}`);
    return claimed.position;
  } catch (e) {
    // Modèle saturé, par exemple : nouvel essai dans une heure
    await db.update(d).set({ error: (e as Error).message.slice(0, 300) }).where(eq(d.position, claimed.position));
    console.error(`[jeux de données] n° ${claimed.position} non lancé : ${(e as Error).message}`);
    return null;
  }
}

export type DatasetStatus = "a_lancer" | "en_cours" | "echec" | "a_relire" | "publie";

/** Toutes les demandes, avec l'état de leur collecte et son nombre de lignes (console d'administration). */
export async function listDatasets() {
  await ensureSeeded();
  const c = schema.collectes;
  const list = await db
    .select({
      d,
      title: c.title,
      status: c.status,
      columns: c.columns,
      rows: sql<number>`(select count(*) from rows r where r.collecte_id = ${d.collecteId} and r.status <> 'rejete')`.mapWith(Number),
    })
    .from(d)
    .leftJoin(c, eq(c.id, d.collecteId))
    .orderBy(asc(d.position));
  return list.map((x) => ({
    ...x.d,
    title: x.title,
    columns: x.columns,
    rows: x.rows,
    state: (x.d.publishedAt
      ? "publie"
      : !x.d.collecteId
        ? "a_lancer"
        : x.status === "done"
          ? "a_relire"
          : x.status === "failed"
            ? "echec"
            : "en_cours") as DatasetStatus,
  }));
}

/** Publie un jeu terminé (son adresse est fixée la première fois) ; null s'il n'est pas prêt. */
export async function publishDataset(position: number, adminId: string) {
  const c = schema.collectes;
  const [x] = await db.select({ d, title: c.title, status: c.status, columns: c.columns }).from(d).innerJoin(c, eq(c.id, d.collecteId)).where(eq(d.position, position));
  if (!x || x.status !== "done" || !x.d.collecteId) return null;
  const slug = x.d.slug ?? `${fileSlug(x.title).slice(0, 70)}-${position}`;
  const description = x.d.description ?? (await autoDescription({ theme: x.d.theme, collecteId: x.d.collecteId, columns: x.columns }));
  const [saved] = await db.update(d).set({ slug, description, publishedAt: new Date(), publishedBy: adminId }).where(eq(d.position, position)).returning();
  return saved;
}

/** Retire un jeu d'Explorer (il reste dans la liste, prêt à être republié). */
export const unpublishDataset = (position: number) => db.update(d).set({ publishedAt: null }).where(eq(d.position, position)).returning();

/** Relance une demande : l'ancienne collecte est supprimée, la suivante repart à zéro. */
export async function relaunchDataset(position: number) {
  const [x] = await db.select().from(d).where(eq(d.position, position));
  if (!x) return null;
  if (x.collecteId) await db.delete(schema.collectes).where(and(eq(schema.collectes.id, x.collecteId), eq(schema.collectes.userId, SYSTEM_USER.id)));
  const [saved] = await db
    .update(d)
    .set({ collecteId: null, launchedAt: null, triedAt: null, error: null, publishedAt: null })
    .where(eq(d.position, position))
    .returning();
  return saved;
}

export type CatalogSort = "recents" | "telecharges";

/** Jeux publiés (Explorer) : recherche dans le titre, la description et la demande, filtre par thème, tri. */
export async function publishedDatasets(opts: { q?: string; theme?: Theme; sort?: CatalogSort; limit?: number } = {}) {
  const c = schema.collectes;
  const conds = [isNotNull(d.publishedAt), isNotNull(d.slug)];
  if (opts.theme) conds.push(eq(d.theme, opts.theme));
  const q = opts.q?.trim().slice(0, 100);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    conds.push(sql`(${c.title} ilike ${like} or ${d.description} ilike ${like} or ${d.request} ilike ${like})`);
  }
  const query = db
    .select({
      slug: d.slug,
      title: c.title,
      request: d.request,
      theme: d.theme,
      description: d.description,
      downloads: d.downloads,
      columns: c.columns,
      publishedAt: d.publishedAt,
      updatedAt: c.finishedAt,
      rows: sql<number>`(select count(*) from rows r where r.collecte_id = ${c.id} and r.status <> 'rejete')`.mapWith(Number),
    })
    .from(d)
    .innerJoin(c, eq(c.id, d.collecteId))
    .where(and(...conds))
    .orderBy(...(opts.sort === "telecharges" ? [desc(d.downloads), desc(d.publishedAt)] : [desc(d.publishedAt)]));
  const list = await (opts.limit ? query.limit(opts.limit) : query);
  return list.map((x) => ({ ...x, slug: x.slug!, publishedAt: x.publishedAt!, updatedAt: x.updatedAt ?? x.publishedAt! }));
}

/** Nombre de jeux publiés par thème (filtres du catalogue). */
export async function publishedThemes() {
  const list = await db
    .select({ theme: d.theme, n: count() })
    .from(d)
    .where(and(isNotNull(d.publishedAt), isNotNull(d.slug)))
    .groupBy(d.theme);
  return new Map(list.filter((x) => isTheme(x.theme)).map((x) => [x.theme as Theme, x.n]));
}

/** Un jeu publié, par son adresse, avec sa collecte. */
export async function publishedDataset(slug: string) {
  const [x] = await db
    .select({ d, collecte: schema.collectes })
    .from(d)
    .innerJoin(schema.collectes, eq(schema.collectes.id, d.collecteId))
    .where(and(eq(d.slug, slug), isNotNull(d.publishedAt)));
  return x ?? null;
}


/* ------------------------------------------------------------------ */
/* Statistiques et description d'un jeu                                */
/* ------------------------------------------------------------------ */

const notRejected = (collecteId: string) => sql`r.collecte_id = ${collecteId} and r.status <> 'rejete'`;

/** Part des lignes où chaque colonne est remplie (de 0 à 1), dans l'ordre des colonnes. */
export async function columnFill(collecteId: string, columns: ColumnDef[]) {
  if (!columns.length) return { total: 0, fill: [] as number[] };
  const filled = columns.map((col) => sql`count(*) filter (where coalesce(r.data ->> ${col.name}, '') <> '')::int`);
  const [row] = await db.execute<Record<string, number>>(
    sql`select count(*)::int as total, ${sql.join(filled.map((f, i) => sql`${f} as ${sql.raw(`c${i}`)}`), sql`, `)} from rows r where ${notRejected(collecteId)}`,
  );
  const total = Number(row?.total ?? 0);
  return { total, fill: columns.map((_, i) => (total ? Number(row[`c${i}`]) / total : 0)) };
}

const KNOWN_SOURCES: [RegExp, string][] = [
  [/openstreetmap\.org$/, "OpenStreetMap"],
  [/openalex\.org$/, "OpenAlex"],
  [/wikidata\.org$|wikipedia\.org$/, "Wikidata"],
  [/fao\.org$/, "FAO"],
];

/** D'où viennent les lignes : grandes sources ouvertes par leur nom, le reste regroupé en « sites web ». */
export async function sourceBreakdown(collecteId: string) {
  const list = await db.execute<{ host: string | null; title: string | null; n: number }>(
    sql`select lower(substring(r.source_url from '^https?://(?:www\\.)?([^/:]+)')) as host, min(r.source_title) as title, count(*)::int as n
      from rows r where ${notRejected(collecteId)} group by 1`,
  );
  const out = new Map<string, number>();
  for (const x of list) {
    const name = x.host
      ? (KNOWN_SOURCES.find(([re]) => re.test(x.host!))?.[1] ?? "Sites web")
      : /^base luka/i.test(x.title ?? "")
        ? "Base Luka"
        : "Connaissances du modèle";
    out.set(name, (out.get(name) ?? 0) + Number(x.n));
  }
  return [...out].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
}

/** À quoi peut servir un jeu, selon son thème. */
const USES: Record<Theme, string> = {
  sante: "Utile pour cartographier l'offre de soins, orienter des patients ou préparer une étude de terrain.",
  commerce: "Utile pour prospecter des clients, étudier un marché local ou choisir un emplacement.",
  loisirs: "Utile pour un guide de la ville, une étude du tourisme ou de la vie nocturne.",
  education: "Utile pour étudier l'offre scolaire, orienter des familles ou des étudiants, ou préparer une enquête.",
  finance: "Utile pour étudier l'accès aux services financiers ou repérer des partenaires.",
  institutions: "Utile pour trouver le bon interlocuteur public ou étudier l'organisation de l'État.",
  organisations: "Utile pour repérer des partenaires, des clients ou des acteurs d'un secteur.",
  personnes: "Utile pour un travail de journalisme, de recherche ou de prise de contact institutionnelle.",
  recherche: "Utile pour une revue de littérature, un mémoire ou un état des lieux de la recherche.",
  statistiques: "Utile pour une analyse, un rapport ou un graphique sur l'évolution d'un secteur.",
};

const pct = (x: number) => `${Math.round(x * 100)} %`;
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Description écrite à partir des données (sans appel au modèle) : contenu, colonnes les mieux remplies, sources, usages.
 * Le premier paragraphe sert de résumé dans le catalogue. */
export async function autoDescription(x: { theme: string | null; collecteId: string; columns: ColumnDef[] }) {
  const [{ total, fill }, sources] = await Promise.all([columnFill(x.collecteId, x.columns), sourceBreakdown(x.collecteId)]);
  const labels = x.columns.map((c) => lowerFirst(c.label));
  const best = x.columns
    .map((c, i) => ({ label: c.label, f: fill[i] }))
    .filter((c) => c.f > 0)
    .sort((a, b) => b.f - a.f)
    .slice(0, 4);
  const parts = [
    `${total.toLocaleString("fr-FR")} ligne${total > 1 ? "s" : ""} réunie${total > 1 ? "s" : ""} par Luka à partir de sources ouvertes. ` +
      `Chaque ligne donne : ${labels.slice(0, -1).join(", ")}${labels.length > 1 ? " et " : ""}${labels.at(-1) ?? ""}.`,
    best.length ? `Colonnes les mieux remplies : ${best.map((b) => `${b.label} (${pct(b.f)})`).join(", ")}.` : "",
    sources.length ? `Sources : ${sources.map((s) => `${s.name} (${s.n.toLocaleString("fr-FR")} ligne${s.n > 1 ? "s" : ""})`).join(", ")}.` : "",
    isTheme(x.theme) ? USES[x.theme] : "",
  ];
  return parts.filter(Boolean).join("\n\n");
}

/** Enregistre la description d'un jeu (vide : elle sera réécrite automatiquement à la publication). */
export const describeDataset = (position: number, description: string) =>
  db.update(d).set({ description: description.trim() || null }).where(eq(d.position, position)).returning();

/** Un téléchargement de plus (sans faire attendre le fichier). */
export function countDownload(slug: string) {
  void db
    .update(d)
    .set({ downloads: sql`${d.downloads} + 1` })
    .where(eq(d.slug, slug))
    .catch(() => {});
}
