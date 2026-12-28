import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { KbValue } from "@/db/schema";
import { categoryFilters, categoryOf, type CategoryCode } from "./categories";
import { cityOnMap } from "./config";
import { worksStatus } from "./connectors/openalex";
import { osmPlacesByUrl, searchOsmPlaces } from "./connectors/osm";
import type { Place } from "./connectors/places";
import { wikidataStatus } from "./connectors/wikidata";
import { recheckFields } from "./kb";
import { acceptsField, type EntityType, kbKey } from "./kb-fields";

/**
 * Revérification de nuit : chaque fiche est recomparée à sa source au moins une fois par mois, sans aucun appel au
 * modèle. Les lieux à OpenStreetMap, les organisations et personnes à Wikidata, les publications à OpenAlex.
 * - Retrouvée : la fiche est datée d'aujourd'hui (verified_at) et les valeurs venues de cette source sont mises à jour.
 * - Disparue de sa source (lieu supprimé de la carte, organisation dissoute, publication rétractée) : la fiche est
 *   signalée à l'équipe dans les corrections, jamais effacée automatiquement.
 * - Introuvable faute d'identifiant : rien ne change ; sa confiance baisse avec le temps (voir entityConfidence).
 */

type Entity = typeof schema.entities.$inferSelect;
const e = schema.entities;

const RECHECK_DAYS = 30;
const BATCH = 50;
/** Recherches d'une ville et d'une catégorie sur OpenStreetMap par passage, pour ménager les serveurs publics. */
const MAX_AREA_SEARCHES = 4;

/** Réserve les fiches de ces types les plus anciennement revérifiées (plusieurs travailleurs ne prennent pas les mêmes). */
async function claim(types: EntityType[]) {
  const due = sql`(select id from kb_entities where type in (${sql.join(types.map((t) => sql`${t}`), sql`, `)})
    and (checked_at is null or checked_at < now() - make_interval(days => ${RECHECK_DAYS}))
    order by checked_at nulls first, verified_at limit ${BATCH} for update skip locked)`;
  return db.update(e).set({ checkedAt: new Date() }).where(inArray(e.id, due)).returning();
}

/** Source injoignable : ces fiches seront reprises au prochain passage. */
async function retryLater(list: Entity[]) {
  if (!list.length) return;
  await db
    .update(e)
    .set({ checkedAt: sql`now() - make_interval(days => ${RECHECK_DAYS - 1})` })
    .where(inArray(e.id, list.map((x) => x.id)));
}

/** Retrouvée à sa source : datée d'aujourd'hui, valeurs de cette source mises à jour. */
async function confirm(x: Entity, values: Record<string, unknown>, src: string, url: string | null) {
  const now = new Date().toISOString();
  const incoming: Record<string, KbValue> = {};
  for (const [f, v] of Object.entries(values)) {
    if (f === "nom" || f === "ville" || !acceptsField(x.type as EntityType, f) || v === undefined || v === null || String(v).trim() === "") continue;
    incoming[f] = { v: typeof v === "number" ? v : String(v).trim().slice(0, 500), n: 1, at: now, src, url };
  }
  await db
    .update(e)
    .set({ fields: recheckFields(x.fields, incoming, src, now), verifiedAt: new Date(), updatedAt: new Date() })
    .where(eq(e.id, x.id));
}

/** Signale la fiche à l'équipe (une seule fois : un signalement déjà examiné n'est pas répété). */
async function flag(x: Entity, note: string, sourceUrl: string | null) {
  const k = schema.kbCorrections;
  const [already] = await db.select({ id: k.id }).from(k).where(and(eq(k.entityId, x.id), isNull(k.userId))).limit(1);
  if (already) return false;
  await db.insert(k).values({ entityId: x.id, entityType: x.type, entityName: x.name, userId: null, kind: "retrait", note, sourceUrl });
  return true;
}

const OSM_URL = /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/;
const osmUrlOf = (x: Entity) => Object.values(x.fields).find((v) => v.url && OSM_URL.test(v.url))?.url ?? null;

type Tally = { checked: number; confirmed: number; flagged: number };

/** Lieux : par leur lien OpenStreetMap ; sinon cherchés par nom dans leur ville, parmi les lieux de leur catégorie. */
async function reverifyPlaces(t: Tally) {
  const list = await claim(["lieu"]);
  t.checked += list.length;
  const linked = list.map((x) => ({ x, url: osmUrlOf(x) })).filter((l): l is { x: Entity; url: string } => l.url !== null);

  if (linked.length) {
    try {
      const places = await osmPlacesByUrl(
        linked.map((l) => l.url),
        (url) => linked.find((l) => l.url === url)?.x.city ?? "",
      );
      const byUrl = new Map(places.map((p) => [p.url, p]));
      for (const { x, url } of linked) {
        const p = byUrl.get(url);
        if (p?.fields.nom && p.fields.categorie) {
          await confirm(x, p.fields, "osm", p.url);
          t.confirmed++;
        } else if (p) {
          // Encore sur la carte, mais sans nom ou sans type de lieu : souvent un établissement fermé
          if (await flag(x, "Revérification : sur OpenStreetMap, ce lieu n'a plus de nom ou de type d'établissement (fermé ?).", url)) t.flagged++;
        } else if (await flag(x, "Revérification : ce lieu a été supprimé d'OpenStreetMap. Vérifier s'il existe encore avant de retirer la fiche.", url)) {
          t.flagged++;
        }
      }
    } catch (err) {
      console.error(`[revérification] OpenStreetMap injoignable : ${(err as Error).message}`);
      await retryLater(linked.map((l) => l.x));
    }
  }

  // Sans lien : une recherche par ville et catégorie retrouve plusieurs fiches à la fois. Absente de la carte, une
  // fiche n'est pas signalée (la carte du Congo est incomplète) : elle vieillit simplement.
  const groups = new Map<string, { city: string; code: CategoryCode; list: Entity[] }>();
  for (const x of list) {
    const code = categoryOf(x.category);
    if (osmUrlOf(x) || !code || !x.city) continue;
    const id = `${x.city}|${code}`;
    if (!groups.has(id)) groups.set(id, { city: x.city, code, list: [] });
    groups.get(id)!.list.push(x);
  }
  const quiet = async () => {};
  for (const [i, g] of [...groups.values()].entries()) {
    if (i >= MAX_AREA_SEARCHES) {
      await retryLater(g.list);
      continue;
    }
    try {
      const places = await searchOsmPlaces([cityOnMap(g.city)], categoryFilters([g.code]), 2000, quiet);
      const byKey = new Map<string, Place>();
      for (const p of places) if (p.fields.nom) byKey.set(kbKey(String(p.fields.nom), g.city), p);
      for (const x of g.list) {
        const p = byKey.get(x.key);
        if (!p) continue;
        await confirm(x, p.fields, "osm", p.url);
        t.confirmed++;
      }
    } catch (err) {
      console.error(`[revérification] recherche OpenStreetMap impossible : ${(err as Error).message}`);
      await retryLater(g.list);
    }
  }
}

/** Organisations et personnes connues de Wikidata. */
async function reverifyWikidata(t: Tally) {
  const list = await claim(["organisation", "personne"]);
  t.checked += list.length;
  const withId = list
    .map((x) => ({ x, id: String(x.fields.wikidata?.v ?? "").toUpperCase() }))
    .filter((w) => /^Q\d+$/.test(w.id));
  if (!withId.length) return;
  try {
    const status = await wikidataStatus(withId.map((w) => w.id));
    for (const { x, id } of withId) {
      const s = status.get(id);
      if (!s) continue;
      const url = `https://www.wikidata.org/wiki/${id}`;
      if (s.missing) {
        if (await flag(x, "Revérification : cette fiche a été supprimée de Wikidata.", url)) t.flagged++;
      } else if (s.dissolved && x.type === "organisation") {
        if (await flag(x, `Revérification : organisation dissoute ou fermée selon Wikidata (${s.dissolved.replace(/-00/g, "")}).`, url)) t.flagged++;
        await confirm(x, s.fields, "wikidata", url);
      } else {
        await confirm(x, x.type === "organisation" ? s.fields : {}, "wikidata", url);
        t.confirmed++;
      }
    }
  } catch (err) {
    console.error(`[revérification] Wikidata injoignable : ${(err as Error).message}`);
    await retryLater(withId.map((w) => w.x));
  }
}

/** Publications connues d'OpenAlex : seule une rétractation compte, le reste ne change pas. */
async function reverifyWorks(t: Tally) {
  const list = await claim(["publication"]);
  t.checked += list.length;
  const withId = list.map((x) => ({ x, id: String(x.fields.openalex?.v ?? "").toUpperCase() })).filter((w) => /^W\d+$/.test(w.id));
  if (!withId.length) return;
  try {
    const status = await worksStatus(withId.map((w) => w.id));
    for (const { x, id } of withId) {
      const s = status.get(id);
      if (!s) continue;
      const url = `https://openalex.org/${id}`;
      if (s.retracted) {
        if (await flag(x, "Revérification : publication rétractée selon OpenAlex.", url)) t.flagged++;
      } else {
        await confirm(x, {}, "openalex", url);
        t.confirmed++;
      }
    }
  } catch (err) {
    console.error(`[revérification] OpenAlex injoignable : ${(err as Error).message}`);
    await retryLater(withId.map((w) => w.x));
  }
}

let running = false;

/** Un passage : au plus 50 fiches de chaque sorte. Rien à faire si toutes ont été revérifiées depuis moins d'un mois. */
export async function reverifyBase(): Promise<Tally | null> {
  if (running) return null;
  running = true;
  const t: Tally = { checked: 0, confirmed: 0, flagged: 0 };
  try {
    await reverifyPlaces(t);
    await reverifyWikidata(t);
    await reverifyWorks(t);
    if (t.checked) console.log(`[revérification] ${t.checked} fiche(s) examinée(s), ${t.confirmed} retrouvée(s) à leur source, ${t.flagged} signalée(s).`);
    return t;
  } finally {
    running = false;
  }
}

/** La nuit au Congo (1 h à 5 h UTC, soit 2 h à 6 h à Brazzaville) : les serveurs publics sont moins sollicités. */
export const isReverifyHour = (d = new Date()) => d.getUTCHours() >= 1 && d.getUTCHours() < 5;
