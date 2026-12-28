import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { CATEGORIES, CATEGORY_CODES, type CategoryCode, categoriesIn, categoryFilters } from "./categories";
import { cityOnMap, seed } from "./config";
import { searchOsmPlaces } from "./connectors/osm";
import type { Place } from "./connectors/places";
import { type KbRecord, upsertEntities } from "./kb";
import { kbKey, norm } from "./kb-fields";

/**
 * Remplissage de la base depuis OpenStreetMap, la nuit : pour chaque ville choisie et chaque catégorie de la liste
 * fermée, les lieux de la carte sont versés dans la base (une fois par mois par paire), sans aucun appel au modèle.
 *
 * Un lieu de la carte peut déjà être connu sous un autre nom (fichier contribué, collecte). Il est rapproché de
 * cette fiche seulement si les deux noms se ressemblent nettement ET que les deux positions sont proches. La position
 * seule ne suffit jamais : beaucoup de fiches partagent un point approximatif (celui de la rue ou du quartier), et
 * une fiche dont la position est partagée par une autre n'est jamais rapprochée.
 */

const s = schema.kbSeeds;
const e = schema.entities;
const RESEED_DAYS = 30;

/** Mots qui ne distinguent pas un établissement d'un autre : articles, et mots des catégories (« pharmacie », « hôtel »). */
const GENERIC = new Set([
  ...["les", "des", "aux", "sur", "pour", "chez", "the", "and", "una", "von", "ets", "sarl", "ste"],
  ...CATEGORY_CODES.flatMap((code) => [CATEGORIES[code].label, ...CATEGORIES[code].words]).flatMap((w) => norm(w).split(" ")),
]);

/** Mots qui distinguent un établissement : au moins 3 lettres (ou un nombre), hors mots génériques. */
export const nameTokens = (name: string) => new Set(norm(name).split(" ").filter((w) => (w.length >= 3 || /\d/.test(w)) && !GENERIC.has(w)));

/** Distance en mètres entre deux points. */
export function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/**
 * Deux noms désignent le même établissement à cette distance :
 * - mêmes mots distinctifs (« Hôtel Olympic Palace » et « Olympic Palace Hotel ») à moins de 100 m ;
 * - ou tous les mots distinctifs de l'un, s'il en a au moins deux, dans l'autre (« Radisson Blu » et
 *   « Radisson Blu M'Bamou Palace ») à moins de 50 m.
 * Un seul mot commun ne suffit pas : « K-Galerie » et « Papa John's (K-Galerie) » sont deux établissements voisins.
 */
export function sameEstablishment(a: Set<string>, b: Set<string>, meters: number) {
  if (!a.size || !b.size) return false;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  if (![...small].every((t) => big.has(t))) return false;
  if (small.size === big.size) return meters <= 100;
  return small.size >= 2 && meters <= 50;
}

/**
 * Les deux noms annoncent des activités différentes (« Pharmacie Sympathique » et « Restaurant Sympathique ») :
 * jamais le même établissement. Un nom sans activité (« Twiga ») ou une activité commune ne s'y opposent pas.
 */
export function differentKinds(a: string, b: string) {
  const x = categoriesIn(a);
  const y = categoriesIn(b);
  return x.length > 0 && y.length > 0 && !x.some((c) => y.includes(c));
}

type Known = { key: string; name: string; city: string; osm: string | null; tokens: Set<string>; pos: { lat: number; lon: number } | null; shared: boolean };

const coord = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) && n !== 0 ? n : null;
};
const posOf = (lat: unknown, lon: unknown) => {
  const a = coord(lat);
  const b = coord(lon);
  return a !== null && b !== null && Math.abs(a) <= 90 && Math.abs(b) <= 180 ? { lat: a, lon: b } : null;
};
/** Point arrondi au mètre près : deux fiches au même point ont une position approximative. */
const spot = (p: { lat: number; lon: number }) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;

/** Lieux déjà connus d'une ville, avec leur lien OpenStreetMap, leurs mots distinctifs et leur position. */
export async function knownPlaces(city: string): Promise<Known[]> {
  const list = await db
    .select({ key: e.key, name: e.name, city: e.city, fields: e.fields })
    .from(e)
    .where(and(eq(e.type, "lieu"), sql`lower(${e.city}) = lower(${city})`));
  const known = list.map((x) => {
    const osm = Object.values(x.fields).find((v) => v.url && /openstreetmap\.org\/(node|way|relation)\/\d+$/.test(v.url))?.url ?? null;
    return { key: x.key, name: x.name, city: x.city ?? city, osm, tokens: nameTokens(x.name), pos: posOf(x.fields.latitude?.v, x.fields.longitude?.v), shared: false };
  });
  const count = new Map<string, number>();
  for (const k of known) if (k.pos) count.set(spot(k.pos), (count.get(spot(k.pos)) ?? 0) + 1);
  for (const k of known) k.shared = !!k.pos && (count.get(spot(k.pos)) ?? 0) > 1;
  return known;
}

/** La fiche connue sous un autre nom qui correspond à ce lieu de la carte, s'il y en a une. */
export function matchKnown(p: Place, known: Known[], city: string): Known | null {
  const byLink = known.find((k) => k.osm === p.url);
  if (byLink) return byLink;
  const name = String(p.fields.nom ?? "");
  // Même nom dans la même ville : la clé de la base suffit, rien à rapprocher
  if (known.some((k) => k.key === kbKey(name, city))) return null;
  const pos = posOf(p.fields.latitude, p.fields.longitude);
  if (!pos) return null;
  const tokens = nameTokens(name);
  let best: { k: Known; d: number } | null = null;
  for (const k of known) {
    if (!k.pos || k.shared || k.osm || differentKinds(name, k.name)) continue;
    const d = distanceM(pos, k.pos);
    if (sameEstablishment(tokens, k.tokens, d) && (!best || d < best.d)) best = { k, d };
  }
  return best?.k ?? null;
}

/** Verse les lieux d'une ville et d'une catégorie trouvés sur la carte. */
export async function seedPair(city: string, code: CategoryCode, places: Place[]) {
  const known = await knownPlaces(city);
  let matched = 0;
  const records: KbRecord[] = [];
  for (const p of places) {
    if (!p.fields.nom) continue;
    const fields: KbRecord["fields"] = { ...p.fields, ville: city };
    const k = matchKnown(p, known, city);
    if (k && k.key !== kbKey(String(p.fields.nom), city)) {
      // Rapproché d'une fiche connue sous un autre nom : on complète cette fiche, sous son nom
      fields.nom = k.name;
      fields.ville = k.city;
      matched++;
    }
    records.push({ fields, city, category: CATEGORIES[code].label, url: p.url });
  }
  const { added, updated } = await upsertEntities(records, "osm", "osm");
  return { found: places.length, added, updated, matched };
}

/** Réserve les paires ville-catégorie à traiter (plusieurs travailleurs ne prennent pas les mêmes). */
async function claim(cities: string[], n: number) {
  await db
    .insert(s)
    .values(cities.flatMap((city) => CATEGORY_CODES.map((category) => ({ city, category }))))
    .onConflictDoNothing();
  const due = sql`(select city, category from kb_seeds
    where city in (${sql.join(cities.map((c) => sql`${c}`), sql`, `)}) and category in (${sql.join(CATEGORY_CODES.map((c) => sql`${c}`), sql`, `)})
      and (seeded_at is null or seeded_at < now() - make_interval(days => ${RESEED_DAYS}))
    order by seeded_at nulls first limit ${n} for update skip locked)`;
  return db.update(s).set({ seededAt: new Date() }).where(sql`(${s.city}, ${s.category}) in ${due}`).returning({ city: s.city, category: s.category });
}

let running = false;

/** Lieux d'une catégorie dans une ville ; une erreur si la carte n'a pas répondu (la paire sera reprise). */
async function fromMap(city: string, code: CategoryCode) {
  let problem: string | null = null;
  const places = await searchOsmPlaces([cityOnMap(city)], categoryFilters([code]), 2000, async (msg, level) => {
    if (level === "warn") problem = msg;
  });
  if (problem && !places.length) throw new Error(problem);
  return places;
}

/** Un passage : quelques paires ville-catégorie. Rien à faire si toutes ont été parcourues depuis moins d'un mois. */
export async function seedBase() {
  if (running || !seed.cities.length) return null;
  running = true;
  const total = { pairs: 0, found: 0, added: 0, matched: 0 };
  try {
    for (const { city, category } of await claim(seed.cities, seed.perPass)) {
      const code = category as CategoryCode;
      try {
        const places = await fromMap(city, code);
        const r = await seedPair(city, code, places);
        await db.update(s).set({ found: r.found, added: r.added, matched: r.matched }).where(and(eq(s.city, city), eq(s.category, category)));
        total.pairs++;
        total.found += r.found;
        total.added += r.added;
        total.matched += r.matched;
      } catch (err) {
        // Carte injoignable : la paire sera reprise demain
        console.error(`[remplissage] ${city}, ${category} : ${(err as Error).message}`);
        await db
          .update(s)
          .set({ seededAt: sql`now() - make_interval(days => ${RESEED_DAYS - 1})` })
          .where(and(eq(s.city, city), eq(s.category, category)));
      }
    }
    if (total.pairs) console.log(`[remplissage] ${total.found} lieu(x) lu(s) sur OpenStreetMap, ${total.added} fiche(s) créée(s), ${total.matched} rapprochée(s) d'une fiche connue.`);
    return total;
  } finally {
    running = false;
  }
}

