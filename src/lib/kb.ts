import { and, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { ColumnDef, KbValue } from "@/db/schema";
import type { Work } from "./connectors/openalex";
import type { EntityKind, WikidataEntity } from "./connectors/wikidata";
import { placeFieldOf, type Place, type PlaceField } from "./connectors/places";
import { categoriesIn, categoryLabel, categoryWords, type CategoryCode, wordsRegex } from "./categories";
import {
  acceptsField,
  cityOfZone,
  type EntityType,
  entityKey,
  fold,
  guessField,
  isExtraKey,
  isKbField,
  type KbField,
  kbKey,
  norm,
  PERSONAL,
  type Relation,
} from "./kb-fields";

export { cityOfZone, ENTITY_TYPES, type EntityType, guessField, KB_FIELDS, KB_LABELS, type KbField, kbKey, MAX_CONTRIBUTION_ROWS } from "./kb-fields";

const e = schema.entities;
const isPlace = eq(e.type, "lieu");

/*
 * Base Luka : fiches communes de lieux, d'organisations, de personnes et de publications, reliées entre elles.
 * Les lieux viennent des lignes validées des collectes (si l'utilisateur accepte de les partager) et des
 * contributions approuvées par l'administrateur ; les collectes suivantes les consultent avant de chercher ailleurs.
 *
 * Seules des informations publiques y entrent. Une personne n'y figure que sous son identité professionnelle
 * publique (nom de signature, ORCID, discipline, affiliation) : jamais de téléphone, d'e-mail, d'adresse ni de
 * photo, et sa fiche est retirée sur simple demande.
 */

/** Champ de la base pour une colonne de collecte : celui choisi à la création, sinon deviné d'après le libellé. */
export function fieldOfColumn(col: ColumnDef): KbField | null {
  if (PERSONAL.test(` ${norm(`${col.name} ${col.label}`)} `)) return null;
  const f = placeFieldOf(col);
  if (f) return isKbField(f) ? f : null;
  return guessField(col.label) ?? guessField(col.name.replace(/_/g, " "));
}

const sameValue = (a: unknown, b: unknown) => {
  const x = fold(String(a ?? "")).replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "").replace(/[\s.\-()/]/g, "");
  const y = fold(String(b ?? "")).replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "").replace(/[\s.\-()/]/g, "");
  if (x === y) return true;
  const digits = /^\+?\d{7,}$/;
  return digits.test(x) && digits.test(y) && (x.replace("+", "").endsWith(y.replace("+", "")) || y.replace("+", "").endsWith(x.replace("+", "")));
};

/** Une ville écrite tout en minuscules ou en majuscules prend une majuscule à chaque mot (« pointe-noire » → « Pointe-Noire »). */
const cityName = (raw: string) => {
  const c = raw.trim().replace(/\s+/g, " ");
  return c === c.toLowerCase() || c === c.toUpperCase() ? c.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, l: string) => sep + l.toUpperCase()) : c;
};

/** Au-delà de cette durée, une valeur confirmée peut être remplacée par une valeur plus récente. */
const STALE_MS = 180 * 86_400_000;

export type KbRecord = { fields: Partial<Record<string, string | number>>; city: string; category?: string | null; url?: string | null };

/**
 * Fusionne des valeurs reçues dans une fiche : confirme une valeur retrouvée, remplace une valeur peu sûre ou ancienne.
 * Une origine qui a déjà confirmé la fiche (`count` faux) la date d'aujourd'hui sans compter une confirmation de plus.
 */
function mergeFields(old: Record<string, KbValue>, incoming: Record<string, KbValue>, now: string, count = true) {
  const fields = { ...old };
  for (const [f, val] of Object.entries(incoming)) {
    const cur = fields[f];
    if (!cur) fields[f] = val;
    // Une valeur retrouvée garde sa source d'origine, et reçoit le lien de la nouvelle si elle n'en avait pas
    else if (sameValue(cur.v, val.v)) fields[f] = { ...cur, n: count ? cur.n + 1 : cur.n, at: now, url: cur.url ?? val.url };
    else if (cur.n <= 1 || Date.now() - Date.parse(cur.at) > STALE_MS) fields[f] = val;
  }
  return fields;
}

/**
 * Revérification à la source (OpenStreetMap, Wikidata) : une valeur retrouvée est datée d'aujourd'hui sans compter
 * une confirmation de plus ; une valeur venue de cette source et changée là-bas est remplacée ; une valeur venue
 * d'ailleurs (collecte, contribution, correction vérifiée) est gardée ; un champ vide est complété.
 */
export function recheckFields(old: Record<string, KbValue>, incoming: Record<string, KbValue>, src: string, now: string) {
  const fields = { ...old };
  for (const [f, val] of Object.entries(incoming)) {
    const cur = fields[f];
    if (!cur) fields[f] = val;
    else if (sameValue(cur.v, val.v)) fields[f] = { ...cur, at: now };
    else if (cur.src === src) fields[f] = { ...val, n: cur.n };
  }
  return fields;
}

/** Note qu'une origine a vu la fiche ; vrai si c'est la première fois (elle compte alors comme une confirmation). */
async function firstSighting(entityId: string, origin: string) {
  const s = schema.kbSightings;
  const [seen] = await db.insert(s).values({ entityId, origin }).onConflictDoNothing().returning({ id: s.entityId });
  return !!seen;
}

/**
 * Ajoute ou complète des lieux. Une valeur retrouvée est confirmée une fois de plus ; une valeur
 * différente remplace l'ancienne seulement si celle-ci n'a été vue qu'une fois ou est ancienne.
 * `origin` (« collecte:<id> », « contribution:<id> ») ne confirme une fiche qu'une seule fois.
 */
export async function upsertEntities(records: KbRecord[], src: string, origin: string): Promise<{ added: number; updated: number }> {
  let added = 0;
  let updated = 0;
  const now = new Date().toISOString();
  const valid = records
    .map((r) => ({ ...r, name: String(r.fields.nom ?? "").trim(), city: cityName(r.fields.ville ? String(r.fields.ville) : r.city) }))
    .filter((r) => r.name.length > 1 && r.name.length <= 150 && r.city.length > 1);

  for (let i = 0; i < valid.length; i += 200) {
    const batch = valid.slice(i, i + 200);
    const keys = [...new Set(batch.map((r) => kbKey(r.name, r.city)))];
    const [existing, removed] = await Promise.all([
      db.select().from(e).where(and(isPlace, inArray(e.key, keys))),
      db.select({ key: schema.kbRemoved.key }).from(schema.kbRemoved).where(and(eq(schema.kbRemoved.type, "lieu"), inArray(schema.kbRemoved.key, keys))),
    ]);
    const byKey = new Map(existing.map((e) => [e.key, e]));
    // Une fiche retirée (demande de retrait, donnée fausse) n'est jamais recréée
    const gone = new Set(removed.map((r) => r.key));

    for (const r of batch) {
      const key = kbKey(r.name, r.city);
      if (gone.has(key)) continue;
      const incoming: Record<string, KbValue> = {};
      for (const [f, v] of Object.entries(r.fields)) {
        if (!(isKbField(f) || isExtraKey(f)) || v === undefined || v === null || String(v).trim() === "") continue;
        incoming[f] = { v: typeof v === "number" ? v : String(v).trim().slice(0, 500), n: 1, at: now, src, url: r.url ?? null };
      }
      const old = byKey.get(key);
      if (!old) {
        const [created] = await db
          .insert(schema.entities)
          .values({ type: "lieu", key, name: r.name, city: r.city, category: categoryLabel(r.category ?? (incoming.categorie?.v as string | undefined)), fields: incoming })
          .onConflictDoNothing()
          .returning();
        if (created) {
          await firstSighting(created.id, origin);
          byKey.set(key, created);
          added++;
        }
        continue;
      }
      const count = await firstSighting(old.id, origin);
      const fields = mergeFields(old.fields, incoming, now, count);
      const [saved] = await db
        .update(schema.entities)
        .set({ fields, confirmations: old.confirmations + (count ? 1 : 0), verifiedAt: new Date(), category: old.category ?? categoryLabel(r.category ?? (incoming.categorie?.v as string | undefined)), updatedAt: new Date() })
        .where(eq(schema.entities.id, old.id))
        .returning();
      byKey.set(key, saved);
      updated++;
    }
  }
  return { added, updated };
}

/**
 * Verse dans la base les lignes validées d'une collecte, si son propriétaire l'a accepté.
 * Les colonnes d'un fichier importé ne sont versées que pour un enrichissement partagé explicitement.
 */
export async function ingestValidatedRows(collecteId: string, rowIds?: string[]) {
  const [c] = await db
    .select({ shareData: schema.collectes.shareData, columns: schema.collectes.columns, zone: schema.collectes.zone, title: schema.collectes.title })
    .from(schema.collectes)
    .where(eq(schema.collectes.id, collecteId));
  if (!c?.shareData) return { added: 0, updated: 0 };
  const mapping = c.columns.map((col) => [col.name, fieldOfColumn(col)] as const).filter((m): m is readonly [string, KbField] => m[1] !== null);
  if (!mapping.some(([, f]) => f === "nom")) {
    // Sans colonne « nom » reconnue, la première colonne identifie l'établissement
    const first = c.columns[0];
    if (first && fieldOfColumn(first) === null && !PERSONAL.test(` ${norm(first.label)} `)) mapping.unshift([first.name, "nom"]);
  }
  if (!mapping.some(([, f]) => f === "nom")) return { added: 0, updated: 0 };
  const city = cityOfZone(c.zone);
  // Sans colonne « catégorie », le titre de la collecte la donne s'il n'en désigne qu'une (« Pharmacies de Brazzaville »)
  const fromTitle = categoriesIn(c.title);
  const category = fromTitle.length === 1 ? fromTitle[0] : undefined;

  const conds = [eq(schema.rows.collecteId, collecteId), eq(schema.rows.status, "valide")];
  if (rowIds?.length) conds.push(inArray(schema.rows.id, rowIds));
  const rows = await db
    .select({ data: schema.rows.data, sourceUrl: schema.rows.sourceUrl, sourceTitle: schema.rows.sourceTitle })
    .from(schema.rows)
    .where(and(...conds));
  // Les conditions de Google Maps limitent la conservation de ses données : une ligne qui en vient n'entre pas dans la base
  const fromGoogle = (r: (typeof rows)[number]) => /google maps/i.test(r.sourceTitle ?? "") || /google\.[a-z.]+\/maps|maps\.google\./i.test(r.sourceUrl ?? "");
  const records: KbRecord[] = rows.filter((r) => !fromGoogle(r)).map((r) => {
    const fields: KbRecord["fields"] = {};
    for (const [col, f] of mapping) {
      const v = r.data[col];
      if (v !== null && v !== undefined && v !== "" && typeof v !== "boolean") fields[f] = v;
    }
    return { fields, city: city ?? "", category, url: r.sourceUrl };
  });
  return upsertEntities(records, "collecte", `collecte:${collecteId}`);
}

/**
 * Partage avec la base publique : obligatoire pour une collecte en formule gratuite (contrepartie de la gratuité),
 * au choix en Premium. Un fichier importé pour être complété reste toujours au choix : il peut contenir des données privées.
 */
export const canKeepPrivate = (plan: string, kind: string) => plan === "premium" || kind === "enrichissement";

/** Lance l'ingestion sans faire attendre l'utilisateur ; une erreur n'a aucun effet sur lui. */
export function ingestLater(collecteId: string, rowIds?: string[]) {
  void ingestValidatedRows(collecteId, rowIds).catch((e) => console.error(`[base] ingestion impossible : ${(e as Error).message}`));
}

const MONTH_MS = 30 * 86_400_000;
/** Une fiche non retrouvée depuis plus d'un an n'est plus servie seule : d'autres sources la recoupent d'abord. */
export const STALE_ENTITY_MS = 365 * 86_400_000;
export const isStaleEntity = (x: { verifiedAt: Date }) => Date.now() - x.verifiedAt.getTime() > STALE_ENTITY_MS;

/**
 * Confiance d'une fiche : 0,8, plus 0,05 par confirmation (0,95 au plus). Passé 6 mois sans être retrouvée,
 * elle perd 0,05 par trimestre, jusqu'à 0,5 : une information ancienne passe derrière une information récente.
 */
export function entityConfidence(x: { confirmations: number; verifiedAt: Date }) {
  const base = Math.min(0.95, 0.8 + 0.05 * (x.confirmations - 1));
  const months = (Date.now() - x.verifiedAt.getTime()) / MONTH_MS;
  const decay = months > 6 ? 0.05 * Math.ceil((months - 6) / 3) : 0;
  return Math.round(Math.max(0.5, base - decay) * 100) / 100;
}

/** Libellé de la source « Base Luka », avec la date de la dernière vérification. */
export function baseSourceTitle(x: { confirmations: number; verifiedAt: Date }) {
  const when = x.verifiedAt.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  return `Base Luka (confirmé ${x.confirmations} fois, vérifié en ${when})`;
}

/** Une fiche de la base, au format des sources de lieux. */
export function entityToPlace(x: typeof schema.entities.$inferSelect): { place: Place; confidence: number } {
  const fields: Place["fields"] = { nom: x.name, ville: x.city ?? "" };
  for (const [f, val] of Object.entries(x.fields)) fields[f as PlaceField] = val.v;
  if (x.category && !fields.categorie) fields.categorie = x.category;
  const url = Object.values(x.fields).find((v) => v.url)?.url ?? "";
  return { place: { fields, url }, confidence: entityConfidence(x) };
}

/** Texte d'une colonne ou d'un champ, en minuscules et sans accents, pour le comparer aux mots cherchés. */
const plain = (x: SQL) => sql`translate(lower(coalesce(${x}, '')), 'àâäéèêëîïôöùûüçœ', 'aaaeeeeiioouuuco')`;
const field = (k: string) => sql`${e.fields} -> ${k} ->> 'v'`;
/** Une des expressions contient l'un des mots (entiers, au singulier ou au pluriel). */
function matchesWords(cols: SQL[], words: string[]) {
  const re = wordsRegex(words);
  return re ? or(...cols.map((col) => sql`${plain(col)} ~ ${re}`)) : undefined;
}

/**
 * Établissements connus d'une ville. Les catégories de la demande (liste fermée) sont cherchées par tous leurs
 * synonymes dans la catégorie et le nom des fiches : « officines » retrouve les fiches rangées en « Pharmacie ».
 * Sans catégorie reconnue, les termes de la recherche servent tels quels.
 */
export async function findInCity(city: string, what: { categories: CategoryCode[]; terms: string[] }, limit: number) {
  if (!city || limit <= 0) return [];
  const words = what.categories.length ? categoryWords(what.categories) : what.terms.flatMap((t) => norm(t).split(" ")).filter((w) => w.length > 3).slice(0, 12);
  const match = matchesWords([sql`${e.category}`, sql`${e.name}`], words);
  if (!match) return [];
  return db
    .select()
    .from(e)
    .where(and(isPlace, sql`${plain(sql`${e.city}`)} = ${norm(city)}`, match))
    .orderBy(sql`${e.verifiedAt} > now() - interval '1 year' desc`, sql`${e.confirmations} desc`)
    .limit(limit);
}

/** Noms d'un pays tels qu'ils figurent dans les fiches (code ISO d'OpenAlex, nom français de Wikidata). */
function countryNames(code: string) {
  const known: Record<string, string[]> = {
    CG: ["republique du congo", "congo", "congo brazzaville"],
    CD: ["republique democratique du congo", "rd congo", "rdc", "congo kinshasa"],
  };
  const fr = new Intl.DisplayNames(["fr"], { type: "region" }).of(code);
  const en = new Intl.DisplayNames(["en"], { type: "region" }).of(code);
  return [...new Set([...(known[code] ?? []), ...[fr, en].filter((n): n is string => !!n && n !== code).map(norm)])];
}

/** La valeur « pays » (alias de table donné) correspond à l'un des pays demandés. */
function inCountries(fieldsCol: SQL, countries: string[]) {
  const pays = sql`translate(lower(regexp_replace(coalesce(${fieldsCol} -> 'pays' ->> 'v', ''), '[^[:alnum:]]+', ' ', 'g')), 'àâäéèêëîïôöùûüç', 'aaaeeeeiioouuuc')`;
  const names = countries.flatMap(countryNames);
  return sql`(upper(${fieldsCol} -> 'pays' ->> 'v') in (${sql.join(countries.map((c) => sql`${c}`), sql`, `)}) or trim(${pays}) in (${sql.join(names.map((n) => sql`${n}`), sql`, `)}))`;
}

/**
 * Organisations ou personnes déjà connues, avant d'interroger Wikidata. Les termes (« banque », « président de la
 * République du Congo ») sont cherchés dans la catégorie, le type ou la fonction. Une personne n'a pas de pays :
 * elle est retenue si elle est membre d'une organisation du pays demandé.
 */
export async function findEntities(type: "organisation" | "personne", what: { terms: string[]; countries: string[] }, limit: number) {
  if (limit <= 0) return [];
  const cols = type === "organisation" ? [sql`${e.category}`, field("type")] : [sql`${e.category}`, field("fonction")];
  const match = matchesWords(cols, what.terms);
  if (!match) return [];
  const conds = [eq(e.type, type), match];
  if (what.countries.length) {
    conds.push(
      type === "organisation"
        ? inCountries(sql`kb_entities.fields`, what.countries)
        : sql`exists (select 1 from entity_links m join kb_entities o on o.id = m.to_id where m.from_id = kb_entities.id and m.relation = 'membre_de' and ${inCountries(sql`o.fields`, what.countries)})`,
    );
  }
  return db.select().from(e).where(and(...conds)).orderBy(sql`${e.verifiedAt} > now() - interval '1 year' desc`, sql`${e.confirmations} desc`).limit(limit);
}

export type KnownWork = { entity: typeof schema.entities.$inferSelect; authors: string[]; institutions: string[]; countries: string[] };

/**
 * Publications déjà connues, avant d'interroger OpenAlex : mots-clés dans le titre ou le résumé, discipline,
 * période, et pays des institutions de leurs auteurs. Les plus récentes d'abord, avec auteurs et institutions.
 */
export async function findPublications(
  what: { keywords: string[]; disciplines: string[]; countries: string[]; from: string | null; to: string | null },
  limit: number,
): Promise<KnownWork[]> {
  if (limit <= 0) return [];
  const conds = [eq(e.type, "publication")];
  const byWords = matchesWords([sql`${e.name}`, field("resume")], what.keywords);
  const byDiscipline = matchesWords([sql`${e.category}`, field("discipline")], what.disciplines);
  if (byWords) conds.push(byWords);
  if (byDiscipline) conds.push(byDiscipline);
  if (!byWords && !byDiscipline && !what.countries.length) return [];
  const year = sql`case when ${field("annee")} ~ '^[0-9]{4}$' then (${field("annee")})::int end`;
  if (what.from) conds.push(sql`${year} >= ${Number(what.from.slice(0, 4))}`);
  if (what.to) conds.push(sql`${year} <= ${Number(what.to.slice(0, 4))}`);
  if (what.countries.length) {
    conds.push(sql`exists (select 1 from entity_links a join entity_links m on m.from_id = a.from_id and m.relation = 'membre_de'
      join kb_entities o on o.id = m.to_id where a.to_id = kb_entities.id and a.relation = 'auteur_de' and ${inCountries(sql`o.fields`, what.countries)})`);
  }
  const pubs = await db.select().from(e).where(and(...conds)).orderBy(sql`${year} desc nulls last`, sql`${e.confirmations} desc`).limit(limit);
  if (!pubs.length) return [];

  // Auteurs de ces publications, et leurs institutions
  const l = schema.entityLinks;
  const authorLinks = await db
    .select({ pub: l.toId, id: e.id, name: e.name })
    .from(l)
    .innerJoin(e, eq(e.id, l.fromId))
    .where(and(eq(l.relation, "auteur_de"), inArray(l.toId, pubs.map((p) => p.id))));
  const people = [...new Set(authorLinks.map((a) => a.id))];
  const orgLinks = people.length
    ? await db
        .select({ person: l.fromId, name: e.name, pays: sql<string | null>`${e.fields} -> 'pays' ->> 'v'` })
        .from(l)
        .innerJoin(e, eq(e.id, l.toId))
        .where(and(eq(l.relation, "membre_de"), inArray(l.fromId, people)))
    : [];
  return pubs.map((entity) => {
    const authors = authorLinks.filter((a) => a.pub === entity.id);
    const orgs = orgLinks.filter((o) => authors.some((a) => a.id === o.person));
    return {
      entity,
      authors: [...new Set(authors.map((a) => a.name))],
      institutions: [...new Set(orgs.map((o) => o.name))],
      countries: [...new Set(orgs.map((o) => o.pays).filter((p): p is string => !!p))],
    };
  });
}

/** Établissements connus, retrouvés par leur nom exact dans une ville (enrichissement d'un fichier). */
export async function findByNames(city: string, names: string[]) {
  const keys = [...new Set(names.map((n) => kbKey(n, city)))];
  const found = new Map<string, typeof schema.entities.$inferSelect>();
  for (let i = 0; i < keys.length; i += 500) {
    for (const x of await db.select().from(e).where(and(isPlace, inArray(e.key, keys.slice(i, i + 500))))) found.set(x.key, x);
  }
  return found;
}

/** Recherche dans toute la base (console d'administration), avec le nombre de liens de chaque fiche. */
export async function kbSearch(q: string, limit = 50, type?: EntityType) {
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  return db
    .select({
      entity: e,
      // Nom de table écrit en toutes lettres : dans une sous-requête, Drizzle omettrait le préfixe de la colonne id
      links: sql<number>`(select count(*) from entity_links l where l.from_id = kb_entities.id or l.to_id = kb_entities.id)`.mapWith(Number),
    })
    .from(e)
    .where(and(type ? eq(e.type, type) : undefined, q ? or(ilike(e.name, like), ilike(e.city, like), ilike(e.category, like)) : undefined))
    .orderBy(sql`${e.updatedAt} desc`)
    .limit(limit);
}

export type EntityInput = {
  type: EntityType;
  name: string;
  city?: string | null;
  category?: string | null;
  fields: Record<string, string | number | null | undefined>;
  url?: string | null;
};

/**
 * Ajoute ou complète une fiche de n'importe quel type et renvoie son identifiant (null si elle est invalide).
 * Les champs hors de la liste de son type sont ignorés : une personne ne reçoit jamais de coordonnées.
 * Une source ouverte (OpenAlex, Wikidata) est sa propre origine : la retrouver là-bas ne compte qu'une fois.
 */
export async function upsertEntity(input: EntityInput, src: string, origin = src): Promise<string | null> {
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, 300);
  const city = input.city?.trim() ? cityName(input.city) : null;
  if (name.length < 2 || (input.type === "lieu" && !city)) return null;
  const now = new Date().toISOString();
  const incoming: Record<string, KbValue> = {};
  for (const [f, v] of Object.entries(input.fields)) {
    if (!acceptsField(input.type, f) || v === undefined || v === null || String(v).trim() === "") continue;
    incoming[f] = { v: typeof v === "number" ? v : String(v).trim().slice(0, 2000), n: 1, at: now, src, url: input.url ?? null };
  }
  const key = entityKey(input.type, name, { city, fields: input.fields });
  const r = schema.kbRemoved;
  const [[old], [removed]] = await Promise.all([
    db.select().from(e).where(and(eq(e.type, input.type), eq(e.key, key))),
    db.select({ id: r.id }).from(r).where(and(eq(r.type, input.type), eq(r.key, key))),
  ]);
  // Une fiche retirée n'est jamais recréée
  if (removed) return null;
  if (!old) {
    const [created] = await db
      .insert(e)
      .values({ type: input.type, key, name, city, category: input.category ?? null, fields: incoming })
      .onConflictDoNothing()
      .returning({ id: e.id });
    if (created) {
      await firstSighting(created.id, origin);
      return created.id;
    }
    // Créée entre-temps par une autre exécution : on la complète
    return upsertEntity(input, src, origin);
  }
  const count = await firstSighting(old.id, origin);
  await db
    .update(e)
    .set({ fields: mergeFields(old.fields, incoming, now, count), confirmations: old.confirmations + (count ? 1 : 0), verifiedAt: new Date(), category: old.category ?? input.category ?? null, city: old.city ?? city, updatedAt: new Date() })
    .where(eq(e.id, old.id));
  return old.id;
}

/** Relie deux fiches (une personne auteur d'une publication…) ; un lien déjà connu est confirmé une fois de plus. */
export async function linkEntities(fromId: string, relation: Relation, toId: string, src: string) {
  if (fromId === toId) return;
  const l = schema.entityLinks;
  await db
    .insert(l)
    .values({ fromId, relation, toId, src })
    .onConflictDoUpdate({
      target: [l.fromId, l.relation, l.toId],
      set: { confirmations: sql`${l.confirmations} + 1`, updatedAt: new Date() },
    });
}

/**
 * Verse dans la base des publications trouvées sur OpenAlex (données ouvertes, CC0), avec leurs auteurs
 * (identité professionnelle seulement) et leurs institutions, reliés entre eux.
 */
export async function ingestWorks(works: Work[]) {
  const src = "openalex";
  const orgIds = new Map<string, string | null>();
  for (const w of works) {
    const f = w.fields;
    if (!f.titre) continue;
    const pub = await upsertEntity(
      {
        type: "publication",
        name: String(f.titre),
        category: f.discipline ? String(f.discipline) : null,
        fields: { date: f.date, annee: f.annee, revue: f.revue, doi: f.doi, discipline: f.discipline, resume: f.resume, langue: f.langue, type_document: f.type_document, lien: f.lien, openalex: w.openalex },
        url: w.url,
      },
      src,
    );
    if (!pub) continue;
    // Au-delà de 20 auteurs (grands consortiums), seuls les premiers sont gardés
    for (const a of w.authors.slice(0, 20)) {
      const person = await upsertEntity(
        {
          type: "personne",
          name: a.name,
          category: f.discipline ? String(f.discipline) : null,
          fields: { orcid: a.orcid, openalex: a.openalex || undefined, affiliation: a.institutions[0]?.name, discipline: f.discipline },
          url: a.orcid ? `https://orcid.org/${a.orcid}` : a.openalex ? `https://openalex.org/${a.openalex}` : null,
        },
        src,
      );
      if (!person) continue;
      await linkEntities(person, "auteur_de", pub, src);
      for (const i of a.institutions.slice(0, 3)) {
        const id = i.openalex || i.name;
        if (!orgIds.has(id)) {
          orgIds.set(
            id,
            await upsertEntity(
              { type: "organisation", name: i.name, fields: { pays: i.country, ror: i.ror, openalex: i.openalex || undefined }, url: i.openalex ? `https://openalex.org/${i.openalex}` : null },
              src,
            ),
          );
        }
        const org = orgIds.get(id);
        if (org) await linkEntities(person, "membre_de", org, src);
      }
    }
  }
}

/**
 * Verse dans la base des fiches Wikidata (CC0) : organisations, et personnes sous leur seule identité publique
 * (fonction, page Wikipédia). Les lieux ont leur propre circuit (cartes) et ne sont pas versés ici.
 */
export async function ingestWikidata(kind: EntityKind, entities: WikidataEntity[]) {
  if (kind !== "organisation" && kind !== "personne") return;
  for (const w of entities) {
    const f = w.fields;
    if (!f.nom) continue;
    await upsertEntity(
      kind === "organisation"
        ? {
            type: "organisation",
            name: f.nom,
            city: f.ville?.split(", ")[0] ?? null,
            category: f.categorie?.split(", ")[0] ?? null,
            fields: { sigle: f.sigle, pays: f.pays, type: f.categorie, description: f.description, ville: f.ville, telephone: f.telephone, site_web: f.site_web?.split(", ")[0], email: f.email, wikidata: w.id },
            url: w.url,
          }
        : {
            type: "personne",
            name: f.nom,
            category: f.poste ?? f.profession?.split(", ")[0] ?? null,
            fields: { fonction: f.poste ?? f.profession, page_profil: f.wikipedia, wikidata: w.id },
            url: w.url,
          },
      "wikidata",
    );
  }
}
