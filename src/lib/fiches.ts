import { and, asc, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { KbValue } from "@/db/schema";
import { ENTITY_LABELS, type EntityType, fieldLabel, type Relation } from "./kb-fields";

/**
 * Fiches publiques de la base commune : une page par lieu, organisation, personne ou publication, visible sans
 * compte et trouvable par les moteurs de recherche. Une personne n'y apparaît que sous les champs autorisés pour
 * son type (identité professionnelle publique) : la liste des champs est déjà filtrée à l'entrée dans la base.
 */

const e = schema.entities;
const l = schema.entityLinks;
type Entity = typeof e.$inferSelect;

export const siteUrl = () => (process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/$/, "");

/** « Pharmacie du Centre » à Brazzaville → pharmacie-du-centre-brazzaville */
export function slugify(...parts: (string | null | undefined)[]) {
  return (
    parts
      .filter(Boolean)
      .join(" ")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80)
      .replace(/-+$/, "") || "fiche"
  );
}

/** Adresse publique d'une fiche : un nom lisible, puis l'identifiant (qui seul fait foi). */
export const ficheHref = (x: { id: string; name: string; city?: string | null; type: string }) =>
  `/fiches/${slugify(x.name, x.type === "lieu" ? x.city : null)}--${x.id}`;

const UUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
/** Décode une adresse sans planter sur un « % » mal formé. */
export const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
export const idOfSlug = (slug: string) => safeDecode(slug).match(UUID)?.[1]?.toLowerCase() ?? null;

/** Libellés des liens, vus depuis la fiche (« Publications » d'un auteur, « Auteurs » d'une publication). */
const LINK_TITLES: Record<Relation, { out: string; in: string }> = {
  auteur_de: { out: "Publications", in: "Auteurs" },
  membre_de: { out: "Organisations", in: "Membres" },
  situe_a: { out: "Situé à", in: "Ce qui s'y trouve" },
};

/** D'où viennent les informations d'une fiche : chaque source, avec un lien quand elle en a un. */
const SOURCE_NAMES: Record<string, string> = {
  osm: "OpenStreetMap",
  openalex: "OpenAlex",
  wikidata: "Wikidata",
  contribution: "Contribution vérifiée par l'équipe Luka",
  collecte: "Collecte validée par un utilisateur",
};
export const sourceName = (src: string) => SOURCE_NAMES[src] ?? src;

/** Mention exigée par la licence d'OpenStreetMap (ODbL) sur toute page qui montre ses données. */
export const OSM_ATTRIBUTION = { text: "© les contributeurs d'OpenStreetMap", href: "https://www.openstreetmap.org/copyright" };

export type FicheField = { key: string; label: string; value: string | number; src: string; url: string | null; confirmations: number; at: string };
export type FicheLink = { title: string; items: { id: string; name: string; type: EntityType; city: string | null; category: string | null }[] };

/** Valeur affichable : les adresses web deviennent des liens, le reste est montré tel quel. */
export const isUrl = (v: unknown) => typeof v === "string" && /^https?:\/\/\S+$/i.test(v.trim());

export async function getFiche(id: string) {
  const [x] = await db.select().from(e).where(eq(e.id, id));
  if (!x) return null;
  const fields: FicheField[] = Object.entries(x.fields as Record<string, KbValue>)
    .filter(([, v]) => v && v.v !== "" && v.v !== null)
    .map(([key, v]) => ({ key, label: fieldLabel(key), value: v.v, src: v.src, url: v.url ?? null, confirmations: v.n, at: v.at }));

  // Liens dans les deux sens, regroupés par relation ; 50 fiches liées au plus par groupe
  const [outgoing, incoming] = await Promise.all([
    db.select({ relation: l.relation, other: l.toId }).from(l).where(eq(l.fromId, id)),
    db.select({ relation: l.relation, other: l.fromId }).from(l).where(eq(l.toId, id)),
  ]);
  const ids = [...new Set([...outgoing, ...incoming].map((r) => r.other))];
  const others = new Map<string, Entity>();
  for (let i = 0; i < ids.length; i += 500) {
    for (const o of await db.select().from(e).where(inArray(e.id, ids.slice(i, i + 500)))) others.set(o.id, o);
  }
  const groups = new Map<string, FicheLink>();
  const push = (title: string, otherId: string) => {
    const o = others.get(otherId);
    if (!o) return;
    if (!groups.has(title)) groups.set(title, { title, items: [] });
    const g = groups.get(title)!;
    if (g.items.length < 50) g.items.push({ id: o.id, name: o.name, type: o.type as EntityType, city: o.city, category: o.category });
  };
  for (const r of outgoing) push(LINK_TITLES[r.relation as Relation]?.out ?? r.relation, r.other);
  for (const r of incoming) push(LINK_TITLES[r.relation as Relation]?.in ?? r.relation, r.other);

  const sources = [...new Map(fields.map((f) => [`${f.src}|${f.url ?? ""}`, { name: sourceName(f.src), url: f.url }])).values()];
  return { entity: x, fields, links: [...groups.values()], sources, fromOsm: fields.some((f) => f.src === "osm") };
}

export const PAGE_SIZE = 30;

/** Recherche publique : nom, ville ou catégorie ; les fiches les plus confirmées puis les plus récemment vérifiées d'abord. */
export async function searchFiches(opts: { q?: string; type?: EntityType; city?: string; page?: number }) {
  const q = opts.q?.trim().slice(0, 100) ?? "";
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const where = and(
    opts.type ? eq(e.type, opts.type) : undefined,
    opts.city ? ilike(e.city, opts.city) : undefined,
    q ? or(ilike(e.name, like), ilike(e.city, like), ilike(e.category, like)) : undefined,
  );
  const page = Math.max(1, Math.min(opts.page ?? 1, 1000));
  const [rows, [{ total }], byType, cities] = await Promise.all([
    db
      .select({ id: e.id, type: e.type, name: e.name, city: e.city, category: e.category, confirmations: e.confirmations, verifiedAt: e.verifiedAt })
      .from(e)
      .where(where)
      .orderBy(desc(e.confirmations), desc(e.verifiedAt), asc(e.name))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db.select({ total: count() }).from(e).where(where),
    db.select({ type: e.type, n: count() }).from(e).groupBy(e.type),
    db.select({ city: e.city, n: count() }).from(e).where(sql`${e.city} is not null`).groupBy(e.city).orderBy(desc(count())).limit(8),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, type: r.type as EntityType })),
    total,
    page,
    counts: Object.fromEntries(byType.map((t) => [t.type, t.n])) as Partial<Record<EntityType, number>>,
    cities: cities.filter((c): c is { city: string; n: number } => !!c.city),
  };
}

/**
 * Toutes les fiches, pour le plan du site (sitemap) : 50 000 adresses au plus par fichier. La page change quand la
 * fiche est modifiée ou revérifiée (elle affiche la date de vérification) : la plus récente des deux dates.
 */
export async function allFiches(limit = 50_000) {
  const changed = sql<Date>`greatest(${e.updatedAt}, ${e.verifiedAt})`.mapWith((v: string | Date) => new Date(v));
  return db.select({ id: e.id, type: e.type, name: e.name, city: e.city, updatedAt: changed }).from(e).orderBy(desc(changed)).limit(limit);
}

/** Au-delà d'un an sans être retrouvée, la fiche avertit que l'information a pu changer. */
export const isOldFiche = (verifiedAt: Date) => Date.now() - verifiedAt.getTime() > 365 * 86_400_000;

export const typeLabel = (t: EntityType) => ENTITY_LABELS[t]?.one ?? t;
