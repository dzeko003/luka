import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { ColumnDef, LogEntry } from "@/db/schema";
import { apify, tavilyKey, tierLimits } from "./config";
import { apifyAvailable, facebookPages, instagramProfiles, instagramUsername, searchGoogleMaps } from "./connectors/apify";
import { FAO_MEASURES, type FaoMeasure, searchStats, STAT_FIELDS, type StatField, type StatValue } from "./connectors/stats";
import { type EntityKind, searchEntities, WIKIDATA_ATTRIBUTION, WIKIDATA_FIELDS, type WikidataEntity, type WikidataField } from "./connectors/wikidata";
import { OPENALEX_ATTRIBUTION, resolveDisciplines, SCHOLAR_FIELDS, type ScholarField, searchWorks, type Work } from "./connectors/openalex";
import { OSM_ATTRIBUTION, searchOsmPlaces, type OsmFilter } from "./connectors/osm";
import { PLACE_FIELDS, placeFieldOf, type Place, type PlaceField } from "./connectors/places";
import { reverseGeocode } from "./connectors/reverse";
import { tavilyConnector } from "./connectors/tavily";
import { readWebsiteContacts, type WebsiteContacts } from "./connectors/website";
import type { SourceDocument } from "./connectors/types";
import { chatJson, LlmError } from "./llm";
import { isSystemEmail } from "./jeux";
import { collecteMail, sendMail } from "./mailer";
import { notify } from "./notifications";
import { CATEGORIES, CATEGORY_CODES, categoriesIn, categoryFilters, categoryOfOsm, type CategoryCode, isCategory } from "./categories";
import { baseSourceTitle, cityOfZone, entityConfidence, entityToPlace, findEntities, findInCity, findPublications, ingestWikidata, ingestWorks, isStaleEntity, type KnownWork } from "./kb";
import { mergeRefresh, refreshDone, refreshReset } from "./refresh";
import { reportError } from "./monitoring";
import { loadSettings } from "./settings";

export type Value = string | number | boolean | null;
export type ExtractedRow = {
  data: Record<string, Value>;
  /** Liens vers les réseaux sociaux, gardés même sans colonne dédiée (pour l'enrichissement). */
  links?: { facebook?: string; instagram?: string; website?: string };
  /** Coordonnées GPS, gardées même sans colonne dédiée (pour retrouver arrondissement et quartier). */
  coords?: { lat: number; lon: number };
  sourceUrl: string | null;
  sourceTitle: string | null;
  confidence: number;
};

/* ------------------------------------------------------------------ */
/* Prompts                                                             */
/* ------------------------------------------------------------------ */

export function describeColumns(columns: ColumnDef[]) {
  return columns
    .map((c) => `- "${c.name}" (${c.type}) : ${c.label}${c.description ? ` — ${c.description}` : ""}`)
    .join("\n");
}

async function planQueries(c: CollecteRecord, max: number) {
  const { data } = await chatJson<{ queries?: string[] }>(
    [
      {
        role: "system",
        content:
          "Tu prépares des recherches web pour collecter des données. Réponds uniquement en JSON : " +
          '{"queries": ["…"]}. Les requêtes doivent être courtes, précises, variées, et rédigées dans la ' +
          "langue la plus susceptible de donner de bons résultats (souvent le français pour l'Afrique francophone).",
      },
      {
        role: "user",
        content: `Demande : ${c.request}\n\nColonnes à remplir :\n${describeColumns(c.columns)}\n\nDonne au maximum ${max} requêtes.`,
      },
    ],
    { userId: c.userId, collecteId: c.id, purpose: "plan" },
    { maxTokens: 2000 },
  );
  const queries = (data.queries ?? []).filter((q) => typeof q === "string" && q.trim()).slice(0, max);
  return queries.length ? queries : [c.request.slice(0, 200)];
}

/* ------------------------------------------------------------------ */
/* Lieux : Google Maps (Premium), OpenStreetMap, réseaux sociaux       */
/* ------------------------------------------------------------------ */

export type PlacesPlan = {
  zones: string[];
  filters: OsmFilter[];
  /** Recherches à taper dans Google Maps (« restaurant », « hôtel »…) */
  searches: string[];
  mapping: Record<string, PlaceField>;
  /** Catégories de la liste fermée : la même pour toutes les formulations d'une demande. */
  categories: CategoryCode[];
  /** Institutions ou sites connus par leur nom (banques, universités, clubs, patrimoine) : Wikidata est aussi consulté. */
  known: boolean;
};

/** L'IA décide si la demande porte sur des lieux et la traduit pour les sources cartographiques. */
async function planPlaces(c: CollecteRecord): Promise<PlacesPlan | null> {
  const { data } = await chatJson<{
    lieux?: boolean;
    connus?: boolean;
    zones?: unknown[];
    filtres?: { cle?: string; valeurs?: unknown[] }[];
    recherches?: unknown[];
    categories?: unknown[];
    colonnes?: Record<string, unknown>;
  }>(
    [
      {
        role: "system",
        content:
          "Tu prépares une recherche de lieux sur des cartes (OpenStreetMap et Google Maps). Réponds uniquement en JSON :\n" +
          '{"lieux": true|false, "connus": true|false, "zones": ["Ville, Pays"], "filtres": [{"cle": "amenity", "valeurs": ["restaurant"]}], ' +
          '"recherches": ["restaurant"], "categories": ["restaurant"], "colonnes": {"<nom_colonne>": "<champ>"}}\n' +
          "- lieux = true seulement si la demande porte sur des lieux physiques qu'on trouve sur une carte " +
          "(établissements, commerces, services, équipements, bâtiments publics…).\n" +
          "- connus = true si la demande vise des institutions ou des sites qu'une encyclopédie connaît par leur nom " +
          "(banques, universités et grandes écoles, clubs sportifs, sièges d'entreprises, ambassades, parcs nationaux, " +
          "sites du patrimoine), false pour des commerces et services de quartier (pharmacies, restaurants, boutiques…).\n" +
          "- zones : les villes, régions ou pays concernés, avec le pays (ex. « Brazzaville, République du Congo »).\n" +
          "- filtres : clés et valeurs de tags OpenStreetMap standards (amenity, tourism, shop, leisure, office, " +
          "healthcare, craft…), en minuscules, avec toutes les valeurs utiles (ex. bar, pub, nightclub pour les bars).\n" +
          "- recherches : les termes courts qu'une personne taperait dans Google Maps, un par type de lieu, " +
          "dans la langue du pays (ex. « restaurant », « hôtel », « boîte de nuit »), sans le nom de la ville.\n" +
          `- categories : les types de lieux demandés, choisis uniquement dans cette liste : ${CATEGORY_CODES.join(", ")}. ` +
          "Ex. « officines » ou « où acheter des médicaments » → pharmacie ; « maquis » → restaurant. Vide si aucun ne convient.\n" +
          `- colonnes : pour chaque colonne qu'une fiche de lieu peut remplir, le champ parmi : ${PLACE_FIELDS.join(", ")}. ` +
          "« note » et « nombre_avis » sont ceux de Google ; « *_abonnes » sont les abonnés des réseaux sociaux ; " +
          "« arrondissement » est la division administrative de la ville ; « autre_contact » un second numéro ou un email ; " +
          "« remarques » une description ou les services du lieu ; « lien_carte » le lien vers la fiche sur la carte ; " +
          "« photo » le lien de la photo principale ; « niveau_prix » petit budget, moyen ou haut de gamme. " +
          "N'inclus pas les colonnes qu'aucun de ces champs ne couvre.",
      },
      { role: "user", content: `Demande : ${c.request}\n\nColonnes :\n${describeColumns(c.columns)}` },
    ],
    { userId: c.userId, collecteId: c.id, purpose: "plan" },
    { maxTokens: 1500 },
  );
  if (!data.lieux) return null;
  const zones = (data.zones ?? []).filter((z): z is string => typeof z === "string" && z.trim().length > 1);
  const filters = (data.filtres ?? [])
    .map((f) => ({
      key: String(f.cle ?? "").trim().toLowerCase(),
      values: (f.valeurs ?? []).map((v) => String(v).trim().toLowerCase()),
    }))
    .filter((f) => f.key && f.values.length);
  const searches = (data.recherches ?? []).filter((q): q is string => typeof q === "string" && q.trim().length > 1).map((q) => q.trim());
  // Catégories choisies dans le plan, complétées par celles que désignent ses filtres et ses recherches : une
  // formulation différente de la même demande retombe sur les mêmes catégories
  const categories = [
    ...new Set([
      ...(data.categories ?? []).filter(isCategory),
      ...filters.flatMap((f) => f.values.map((v) => categoryOfOsm(f.key, v))).filter((x): x is CategoryCode => x !== null),
      ...searches.flatMap(categoriesIn),
    ]),
  ].slice(0, 6);
  // Les étiquettes OpenStreetMap de ces catégories s'ajoutent à celles du plan (bar → bar, pub, biergarten)
  for (const extra of categoryFilters(categories)) {
    const same = filters.find((f) => f.key === extra.key);
    if (same) same.values = [...new Set([...same.values, ...extra.values])];
    else filters.push(extra);
  }
  const mapping: Record<string, PlaceField> = {};
  for (const col of c.columns) {
    // Champ choisi à la création de la collecte (suggestion ou modèle) : prioritaire sur l'avis de l'IA
    const fixed = placeFieldOf(col);
    if (fixed) {
      mapping[col.name] = fixed;
      continue;
    }
    const field = data.colonnes?.[col.name];
    if (typeof field === "string" && (PLACE_FIELDS as readonly string[]).includes(field)) mapping[col.name] = field as PlaceField;
  }
  // La première colonne identifie la ligne : sans elle, les fiches seraient inutilisables
  if (!mapping[c.columns[0].name]) mapping[c.columns[0].name] = "nom";
  return zones.length && (filters.length || searches.length) ? { zones, filters, searches, mapping, categories, known: data.connus === true } : null;
}

export function placeToRow(c: CollecteRecord, plan: PlacesPlan, p: Place, sourceTitle: string, confidence: number): ExtractedRow {
  const data: Record<string, Value> = {};
  for (const col of c.columns) {
    const field = plan.mapping[col.name];
    data[col.name] = field ? normalizeValue(p.fields[field], col.type) : null;
  }
  const links = {
    facebook: p.fields.facebook as string | undefined,
    instagram: p.fields.instagram as string | undefined,
    website: p.fields.site_web as string | undefined,
  };
  const lat = Number(p.fields.latitude);
  const lon = Number(p.fields.longitude);
  const coords = Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon) ? { lat, lon } : undefined;
  return { data, links, coords, sourceUrl: p.url || null, sourceTitle, confidence };
}

/** Base Luka : établissements déjà vérifiés par d'autres utilisateurs, utilisés avant toute autre source. */
async function fromKnowledgeBase(c: CollecteRecord, plan: PlacesPlan, found: RowSet): Promise<ExtractedRow[]> {
  try {
    const what = { categories: plan.categories, terms: [...plan.searches, ...plan.filters.flatMap((f) => f.values)] };
    const known = (await Promise.all(plan.zones.slice(0, 5).map((z) => findInCity(cityOfZone(z) ?? "", what, c.maxRows)))).flat().slice(0, c.maxRows);
    if (plan.categories.length) await addLog(c.id, `Catégories : ${plan.categories.map((k) => CATEGORIES[k].label).join(", ")}.`);
    if (!known.length) return [];
    const toRow = (e: (typeof known)[number]) => {
      const { place, confidence } = entityToPlace(e);
      return placeToRow(c, plan, place, baseSourceTitle(e), confidence);
    };
    const fresh = known.filter((e) => !isStaleEntity(e));
    const stale = known.filter(isStaleEntity);
    found.add(fresh.map(toRow));
    await addLog(
      c.id,
      `Base Luka : ${fresh.length} établissement(s) déjà connu(s) et vérifié(s)` +
        (stale.length ? `, ${stale.length} non revérifié(s) depuis plus d'un an, recoupé(s) avec les autres sources.` : "."),
    );
    return stale.map(toRow);
  } catch (e) {
    await addLog(c.id, `Base Luka ignorée : ${(e as Error).message}`, "warn");
    return [];
  }
}

/** Arrondissement, quartier et rue retrouvés à partir des coordonnées GPS (gratuit, 1 lieu par seconde). */
async function enrichFromCoordinates(c: CollecteRecord, plan: PlacesPlan, rows: ExtractedRow[]) {
  const isEmpty = (v: Value) => v === null || v === "";
  const cols = c.columns.filter((col) => ["arrondissement", "quartier", "rue", "adresse"].includes(plan.mapping[col.name]));
  // L'adresse seule ne justifie pas l'étape : on ne la complète que si l'arrondissement ou le quartier sont demandés
  if (!cols.some((col) => plan.mapping[col.name] !== "adresse")) return;
  const todo = rows.filter((r) => r.coords && cols.some((col) => isEmpty(r.data[col.name])));
  const batch = todo.slice(0, tierLimits(c.tier).maxReverseGeocode);
  if (!batch.length) return;
  await addLog(c.id, `Arrondissements et quartiers : ${batch.length} lieu(x) situé(s) d'après leurs coordonnées (environ ${Math.ceil(batch.length / 55)} min)…`);
  let n = 0;
  for (const [i, r] of batch.entries()) {
    const a = await reverseGeocode(r.coords!.lat, r.coords!.lon);
    if (a) {
      let changed = false;
      for (const col of cols) {
        const field = plan.mapping[col.name];
        const v = field === "adresse" ? [a.rue, a.quartier].filter(Boolean).join(", ") : a[field as "arrondissement" | "quartier" | "rue"];
        if (v && isEmpty(r.data[col.name])) {
          r.data[col.name] = v;
          changed = true;
        }
      }
      if (changed) n++;
    }
    if (i % 50 === 49) await setProgress(c.id, 85 + (5 * i) / batch.length);
  }
  await addLog(c.id, `Arrondissements et quartiers : ${n} ligne(s) complétée(s).`);
}

/** Budget Apify d'une collecte : chaque robot reçoit ce qui reste, Apify l'arrête au-delà. */
export class Budget {
  spent = 0;
  constructor(readonly max: number) {}
  get left() {
    return Math.max(0, this.max - this.spent);
  }
}

const usd = (n: number) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} $`;

/** Google Maps (Premium) puis OpenStreetMap pour compléter. */
async function collectPlaces(c: CollecteRecord, plan: PlacesPlan, found: RowSet, budget: Budget | null) {
  const log = (m: string, level?: LogEntry["level"]) => addLog(c.id, m, level);
  const wantsContacts = Object.values(plan.mapping).some((f) =>
    ["email", "facebook", "instagram", "tiktok", "linkedin", "x", "youtube", "instagram_abonnes", "facebook_abonnes"].includes(f),
  );

  if (budget && plan.searches.length) {
    const zones = plan.zones.slice(0, 5);
    for (const [i, zone] of zones.entries()) {
      const wanted = Math.ceil((c.maxRows - found.size) / (zones.length - i));
      // Une part du budget est gardée pour les réseaux sociaux
      const share = budget.left * (wantsContacts ? 0.75 : 1) / (zones.length - i);
      if (wanted <= 0 || share < 0.5) break;
      await log(`Google Maps : ${plan.searches.join(", ")} à ${zone} (jusqu'à ${wanted} lieux, ${usd(share)} max)…`);
      try {
        const { places, costUsd, status } = await searchGoogleMaps(zone, plan.searches, {
          maxPlaces: wanted,
          maxUsd: share,
          contacts: wantsContacts,
          onProgress: (m) => log(`Google Maps : ${m}`),
        });
        budget.spent += costUsd;
        found.add(places.map((p) => placeToRow(c, plan, p, "Google Maps (via Apify)", 0.9)));
        await log(
          `Google Maps : ${places.length} lieu(x) à ${zone}, coût ${usd(costUsd)}` + (status === "SUCCEEDED" ? "." : ` (arrêt : ${status.toLowerCase()}).`),
        );
      } catch (e) {
        await log(`Google Maps ignoré : ${(e as Error).message}`, "warn");
      }
      await setProgress(c.id, 10 + (30 * (i + 1)) / zones.length);
    }
  }

  // OpenStreetMap : gratuit, complète ce que Google Maps n'a pas donné
  if (found.size < c.maxRows && plan.filters.length) {
    try {
      const places = await searchOsmPlaces(plan.zones, plan.filters, c.maxRows - found.size, (m, level) => log(m, level));
      found.add(places.map((p) => placeToRow(c, plan, p, OSM_ATTRIBUTION, 0.8)));
    } catch (e) {
      await log(`OpenStreetMap ignoré : ${(e as Error).message}`, "warn");
    }
  }
  await setProgress(c.id, 45);
}

/** Premium : complète les lignes avec les pages Facebook et les comptes Instagram publics des établissements. */
export async function enrichFromSocial(c: CollecteRecord, plan: PlacesPlan, rows: ExtractedRow[], budget: Budget) {
  const colsFor = (...fields: PlaceField[]) => c.columns.filter((col) => fields.includes(plan.mapping[col.name]));
  const isEmpty = (v: Value) => v === null || v === "";
  const fillable = colsFor("email", "telephone", "site_web", "description", "adresse", "categorie");
  const igFollowers = colsFor("instagram_abonnes");
  const fbFollowers = colsFor("facebook_abonnes");

  const fill = (row: ExtractedRow, profile: { [k: string]: string | number | undefined }, followerCols: ColumnDef[]) => {
    let changed = false;
    for (const col of followerCols)
      if (isEmpty(row.data[col.name]) && profile.followers !== undefined) {
        row.data[col.name] = normalizeValue(profile.followers, col.type);
        changed = true;
      }
    for (const col of fillable) {
      const v = profile[plan.mapping[col.name]];
      if (isEmpty(row.data[col.name]) && v) {
        row.data[col.name] = normalizeValue(v, col.type);
        changed = true;
      }
    }
    return changed;
  };
  const needs = (row: ExtractedRow, followerCols: ColumnDef[]) =>
    [...followerCols, ...fillable].some((col) => isEmpty(row.data[col.name]));

  // Instagram : 0,0026 $ par profil environ
  const igRows = igFollowers.length || fillable.length ? rows.filter((r) => r.links?.instagram && needs(r, igFollowers)) : [];
  const igTargets = new Map<string, ExtractedRow[]>();
  for (const r of igRows) {
    const u = instagramUsername(r.links!.instagram!);
    if (u) igTargets.set(u, [...(igTargets.get(u) ?? []), r]);
  }
  const igBudget = budget.left * (igFollowers.length ? 0.4 : 0.25);
  const igNames = [...igTargets.keys()].slice(0, Math.floor(igBudget / 0.003));
  if (igNames.length) {
    await addLog(c.id, `Instagram : lecture de ${igNames.length} compte(s) public(s)…`);
    try {
      const { profiles, costUsd } = await instagramProfiles(igNames, igBudget);
      budget.spent += costUsd;
      let n = 0;
      for (const [name, p] of profiles) for (const r of igTargets.get(name) ?? []) if (fill(r, p, igFollowers)) n++;
      await addLog(c.id, `Instagram : ${n} ligne(s) complétée(s), coût ${usd(costUsd)}.`);
    } catch (e) {
      await addLog(c.id, `Instagram ignoré : ${(e as Error).message}`, "warn");
    }
  }
  await setProgress(c.id, 92);

  // Facebook : environ 0,012 $ par page
  const fbRows = rows.filter((r) => r.links?.facebook && needs(r, fbFollowers));
  const fbBudget = budget.left;
  const fbUrls = [...new Set(fbRows.map((r) => r.links!.facebook!))].slice(0, Math.floor(fbBudget / 0.013));
  if (fbUrls.length && (fbFollowers.length || fillable.length)) {
    await addLog(c.id, `Facebook : lecture de ${fbUrls.length} page(s) publique(s)…`);
    try {
      const { pages, costUsd, key } = await facebookPages(fbUrls, fbBudget);
      budget.spent += costUsd;
      let n = 0;
      for (const r of fbRows) {
        const p = pages.get(key(r.links!.facebook!));
        if (p && fill(r, p, fbFollowers)) n++;
      }
      await addLog(c.id, `Facebook : ${n} ligne(s) complétée(s), coût ${usd(costUsd)}.`);
    } catch (e) {
      await addLog(c.id, `Facebook ignoré : ${(e as Error).message}`, "warn");
    }
  }
}

/* ------------------------------------------------------------------ */
/* Publications scientifiques : OpenAlex                               */
/* ------------------------------------------------------------------ */

export type ScholarPlan = {
  disciplines: string[];
  keywords: string[];
  countries: string[];
  from: string | null;
  to: string | null;
  sort: "recent" | "cite";
  mapping: Record<string, ScholarField>;
};

/** L'IA décide si la demande porte sur des publications scientifiques et la traduit pour OpenAlex. */
async function planScholarly(c: CollecteRecord): Promise<ScholarPlan | null> {
  const today = new Date().toISOString().slice(0, 10);
  const { data } = await chatJson<{
    publications?: boolean;
    disciplines?: unknown[];
    mots_cles?: unknown[];
    pays?: unknown[];
    depuis?: unknown;
    jusqua?: unknown;
    tri?: unknown;
    colonnes?: Record<string, unknown>;
  }>(
    [
      {
        role: "system",
        content:
          "Tu prépares une recherche dans OpenAlex, la base mondiale des publications scientifiques. Réponds uniquement en JSON :\n" +
          '{"publications": true|false, "disciplines": ["geography"], "mots_cles": ["urban erosion", "érosion urbaine"], "pays": ["CG"], "depuis": "AAAA-MM-JJ"|null, ' +
          '"jusqua": "AAAA-MM-JJ"|null, "tri": "recent"|"cite", "colonnes": {"<nom_colonne>": "<champ>"}}\n' +
          "- publications = true seulement si la demande porte sur des travaux de recherche (articles, thèses, publications, " +
          "travaux scientifiques, chercheurs et leurs publications).\n" +
          "- disciplines : les disciplines demandées, en anglais, telles que la demande les formule, sans les restreindre : " +
          "« informatique » → « computer science » (pas une spécialité de l'informatique), « médecine » → « medicine », " +
          "« géographie » → « geography », « santé publique » → « public health ». Vide si la demande n'en cite pas.\n" +
          "- mots_cles : seulement si la demande précise un sujet plus étroit que la discipline (ex. érosion, inondations, " +
          "transport) : 2 à 6 termes courts, en anglais ET en français, cherchés dans le titre et le résumé. " +
          "Ne répète pas le nom de la discipline. Vide sinon.\n" +
          "- pays : codes ISO à deux lettres du pays des institutions des auteurs (République du Congo = CG, " +
          "République démocratique du Congo = CD). Si « congolais » n'est pas précisé, mets les deux. Vide si aucun pays.\n" +
          `- depuis / jusqua : période demandée (aujourd'hui : ${today}). Pour « les dernières » sans période, mets depuis = il y a 3 ans.\n` +
          "- tri : « cite » si la demande veut les plus citées ou les plus importantes, sinon « recent ».\n" +
          `- colonnes : pour chaque colonne qu'une publication peut remplir, le champ parmi : ${SCHOLAR_FIELDS.join(", ")}. ` +
          "« auteurs » est la liste des auteurs, « institutions » leurs universités ou centres, « pays » les pays de ces institutions, " +
          "« revue » la revue ou l'éditeur, « discipline » le sous-domaine, « domaine » le grand domaine, « acces_libre » oui ou non, " +
          "« resume » le résumé. N'inclus pas les colonnes qu'aucun de ces champs ne couvre.",
      },
      { role: "user", content: `Demande : ${c.request}\n\nColonnes :\n${describeColumns(c.columns)}` },
    ],
    { userId: c.userId, collecteId: c.id, purpose: "plan" },
    { maxTokens: 1200 },
  );
  if (!data.publications) return null;
  const strings = (v: unknown[] | undefined) => (v ?? []).filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
  const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const mapping: Record<string, ScholarField> = {};
  for (const col of c.columns) {
    const field = data.colonnes?.[col.name];
    if (typeof field === "string" && (SCHOLAR_FIELDS as readonly string[]).includes(field)) mapping[col.name] = field as ScholarField;
  }
  // La première colonne identifie la ligne : sans elle, les publications seraient inutilisables
  if (!mapping[c.columns[0].name]) mapping[c.columns[0].name] = "titre";
  const plan: ScholarPlan = {
    disciplines: strings(data.disciplines).slice(0, 4),
    keywords: strings(data.mots_cles).slice(0, 8),
    countries: strings(data.pays).map((p) => p.toUpperCase()).filter((p) => /^[A-Z]{2}$/.test(p)),
    from: date(data.depuis),
    to: date(data.jusqua),
    sort: data.tri === "cite" ? "cite" : "recent",
    mapping,
  };
  // Sans sujet ni pays, la recherche renverrait n'importe quelle publication
  return plan.disciplines.length || plan.keywords.length || plan.countries.length ? plan : null;
}

function workToRow(c: CollecteRecord, plan: ScholarPlan, w: Work): ExtractedRow {
  const data: Record<string, Value> = {};
  for (const col of c.columns) {
    const field = plan.mapping[col.name];
    data[col.name] = field ? normalizeValue(w.fields[field], col.type) : null;
  }
  return { data, sourceUrl: w.url, sourceTitle: OPENALEX_ATTRIBUTION, confidence: 0.9 };
}

/** Une publication de la base, au format d'OpenAlex. */
function knownWorkToRow(c: CollecteRecord, plan: ScholarPlan, k: KnownWork): ExtractedRow {
  const fields: Work["fields"] = { titre: k.entity.name, auteurs: k.authors.join(", "), institutions: k.institutions.join(", "), pays: k.countries.join(", ") };
  for (const [f, val] of Object.entries(k.entity.fields)) if ((SCHOLAR_FIELDS as readonly string[]).includes(f)) fields[f as ScholarField] = val.v;
  const url = Object.values(k.entity.fields).find((v) => v.url)?.url ?? (fields.lien ? String(fields.lien) : "");
  return { ...workToRow(c, plan, { openalex: "", fields, url, authors: [] }), sourceTitle: baseSourceTitle(k.entity), confidence: Math.max(entityConfidence(k.entity), 0.85) };
}

/** Publications déjà dans la base commune, avant OpenAlex. Le tri par citations reste à OpenAlex, seul à les compter. */
async function worksFromKnowledgeBase(c: CollecteRecord, plan: ScholarPlan, keywords: string[], found: RowSet): Promise<ExtractedRow[] | undefined> {
  if (plan.sort === "cite") return;
  try {
    const known = await findPublications(
      { keywords, disciplines: plan.disciplines, countries: plan.countries, from: plan.from, to: plan.to },
      c.maxRows - found.size,
    );
    if (!known.length) return;
    // Une publication ne change pas : seule une fiche jamais revérifiée depuis un an attend qu'OpenAlex la recoupe
    const fresh = known.filter((k) => !isStaleEntity(k.entity));
    found.add(fresh.map((k) => knownWorkToRow(c, plan, k)));
    await addLog(c.id, `Base Luka : ${fresh.length} publication(s) déjà connue(s).`);
    return known.filter((k) => isStaleEntity(k.entity)).map((k) => knownWorkToRow(c, plan, k));
  } catch (e) {
    await addLog(c.id, `Base Luka ignorée : ${(e as Error).message}`, "warn");
  }
}

/** Publications trouvées sur OpenAlex ; elles alimentent aussi la base commune (publications, auteurs, institutions). */
async function collectWorks(c: CollecteRecord, plan: ScholarPlan, found: RowSet) {
  let disciplines: { name: string; subfields: string[] }[] = [];
  try {
    disciplines = await resolveDisciplines(plan.disciplines);
  } catch (e) {
    await addLog(c.id, `Disciplines non reconnues : ${(e as Error).message}`, "warn");
  }
  // Discipline introuvable dans la classification : elle est cherchée comme un mot-clé
  const keywords = disciplines.length < plan.disciplines.length && !plan.keywords.length ? plan.disciplines : plan.keywords;
  const staleWorks = (await worksFromKnowledgeBase(c, plan, plan.keywords, found)) ?? [];
  if (found.size >= c.maxRows) return;
  const what = [
    disciplines.length ? `discipline : ${disciplines.map((d) => d.name).join(", ")}` : null,
    keywords.length ? `« ${keywords.join(" », « ")} »` : null,
    plan.countries.length ? `institutions : ${plan.countries.join(", ")}` : null,
    plan.from || plan.to ? `${plan.from ?? "…"} → ${plan.to ?? "aujourd'hui"}` : null,
  ].filter(Boolean);
  await addLog(c.id, `OpenAlex : publications ${what.join(" · ")}${plan.sort === "cite" ? ", les plus citées d'abord" : ", les plus récentes d'abord"}…`);
  try {
    const { works, total } = await searchWorks(
      { subfields: disciplines.flatMap((d) => d.subfields), keywords, countries: plan.countries, from: plan.from, to: plan.to, sort: plan.sort, max: c.maxRows - found.size },
      (m) => addLog(c.id, m),
    );
    found.add(works.map((w) => workToRow(c, plan, w)));
    await addLog(c.id, `OpenAlex : ${works.length} publication(s) gardée(s) sur ${total} trouvée(s).`);
    void ingestWorks(works).catch((e) => console.error(`[base] publications non versées : ${(e as Error).message}`));
  } catch (e) {
    await addLog(c.id, `OpenAlex ignoré : ${(e as Error).message}`, "warn");
  }
  found.add(staleWorks);
  await setProgress(c.id, 45);
}

/* ------------------------------------------------------------------ */
/* Statistiques : Banque mondiale, OMS                                 */
/* ------------------------------------------------------------------ */

type StatsPlan = {
  themes: string[];
  codes: string[];
  products: string[];
  measures: FaoMeasure[];
  countries: string[];
  from: number | null;
  to: number | null;
  latestOnly: boolean;
  mapping: Record<string, StatField>;
};

/** L'IA décide si la demande porte sur des statistiques et la traduit pour la Banque mondiale et l'OMS. */
async function planStats(c: CollecteRecord): Promise<StatsPlan | null> {
  const year = new Date().getFullYear();
  const { data } = await chatJson<{
    statistiques?: boolean;
    themes?: unknown[];
    codes?: unknown[];
    produits?: unknown[];
    mesures?: unknown[];
    pays?: unknown[];
    depuis?: unknown;
    jusqua?: unknown;
    derniere?: boolean;
    colonnes?: Record<string, unknown>;
  }>(
    [
      {
        role: "system",
        content:
          "Tu prépares une recherche de statistiques officielles (Banque mondiale, Organisation mondiale de la santé, FAO). Réponds uniquement en JSON :\n" +
          '{"statistiques": true|false, "themes": ["total population"], "codes": ["SP.POP.TOTL"], "produits": [], "mesures": [], "pays": ["CG"], ' +
          '"depuis": 2015|null, "jusqua": 2023|null, "derniere": true|false, "colonnes": {"<nom_colonne>": "<champ>"}}\n' +
          "- statistiques = true si la demande veut des chiffres nationaux ou régionaux : population, économie (PIB, inflation, " +
          "commerce), santé (paludisme, mortalité, vaccination), éducation, emploi, énergie, agriculture, environnement.\n" +
          "- themes : chaque chiffre demandé, en anglais, avec les mots des indicateurs officiels " +
          "(« total population », « GDP growth », « malaria incidence », « primary school enrollment »). 0 à 4 ; " +
          "vide si la demande ne porte que sur des produits agricoles.\n" +
          "- produits : pour la production agricole ou animale d'un produit précis (FAO), son nom en anglais au singulier ou tel que " +
          "la FAO le nomme (« cassava », « maize », « groundnuts », « plantains », « cattle », « goats », « palm oil »). Vide sinon.\n" +
          `- mesures : pour ces produits, parmi ${Object.keys(FAO_MEASURES).join(", ")} (production en tonnes, superficie récoltée, ` +
          "rendement, cheptel = nombre d'animaux, abattus = animaux abattus). Production par défaut.\n" +
          "- codes : les codes d'indicateurs de la Banque mondiale que tu connais avec certitude (SP.POP.TOTL, NY.GDP.MKTP.CD…), sinon vide.\n" +
          "- pays : codes ISO à deux lettres (République du Congo = CG, République démocratique du Congo = CD). « Congo » seul = CG.\n" +
          `- depuis / jusqua : années demandées (nous sommes en ${year}). null si non précisé.\n` +
          "- derniere = true si la demande ne veut que le chiffre le plus récent (pas d'évolution, pas de période).\n" +
          `- colonnes : pour chaque colonne qu'une valeur statistique peut remplir, le champ parmi : ${STAT_FIELDS.join(", ")}. ` +
          "Une colonne qui contient le chiffre lui-même (population, production, taux…) reçoit « valeur ». " +
          "N'inclus pas les colonnes qu'aucun champ ne couvre.",
      },
      { role: "user", content: `Demande : ${c.request}\n\nColonnes :\n${describeColumns(c.columns)}` },
    ],
    { userId: c.userId, collecteId: c.id, purpose: "plan" },
    { maxTokens: 900 },
  );
  if (!data.statistiques) return null;
  const strings = (v: unknown[] | undefined) => (v ?? []).filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
  const yearOf = (v: unknown) => (typeof v === "number" && v >= 1950 && v <= year + 1 ? Math.round(v) : typeof v === "string" && /^\d{4}$/.test(v) ? Number(v) : null);
  const mapping: Record<string, StatField> = {};
  for (const col of c.columns) {
    const field = data.colonnes?.[col.name];
    if (typeof field === "string" && (STAT_FIELDS as readonly string[]).includes(field)) mapping[col.name] = field as StatField;
  }
  if (!Object.values(mapping).includes("valeur")) return null; // sans colonne pour le chiffre, rien à remplir
  if (!mapping[c.columns[0].name]) mapping[c.columns[0].name] = "indicateur";
  const plan: StatsPlan = {
    themes: strings(data.themes).slice(0, 4),
    codes: strings(data.codes).slice(0, 4),
    products: strings(data.produits).slice(0, 4),
    measures: strings(data.mesures).filter((m): m is FaoMeasure => m in FAO_MEASURES),
    countries: strings(data.pays).map((p) => p.toUpperCase()).filter((p) => /^[A-Z]{2}$/.test(p)),
    from: yearOf(data.depuis),
    to: yearOf(data.jusqua),
    latestOnly: data.derniere === true,
    mapping,
  };
  return (plan.themes.length || plan.codes.length || plan.products.length) && plan.countries.length ? plan : null;
}

function statToRow(c: CollecteRecord, plan: StatsPlan, v: StatValue): ExtractedRow {
  const data: Record<string, Value> = {};
  for (const col of c.columns) {
    const field = plan.mapping[col.name];
    data[col.name] = field ? normalizeValue(v.fields[field], col.type) : null;
  }
  return { data, sourceUrl: v.url, sourceTitle: v.source, confidence: 0.95 };
}

/** Analyse la demande puis lit les statistiques officielles ; false si la demande n'en est pas. */
async function collectStats(c: CollecteRecord, found: RowSet): Promise<boolean> {
  let plan: StatsPlan | null = null;
  try {
    plan = await planStats(c);
  } catch (e) {
    await addLog(c.id, `Analyse des statistiques ignorée : ${(e as Error).message}`, "warn");
  }
  if (!plan) return false;
  // Une ligne par indicateur, pays et année : ces colonnes distinguent les lignes
  found.distinguishBy(c.columns.filter((col) => ["indicateur", "annee", "pays"].includes(plan.mapping[col.name] ?? "")).map((col) => col.name));
  try {
    const { values } = await searchStats(
      { themes: plan.themes, codes: plan.codes, products: plan.products, measures: plan.measures, countries: plan.countries, from: plan.from, to: plan.to, latestOnly: plan.latestOnly, max: c.maxRows - found.size },
      (m) => addLog(c.id, m),
    );
    found.add(values.map((v) => statToRow(c, plan, v)));
    await addLog(c.id, `Statistiques : ${values.length} valeur(s) trouvée(s).`);
  } catch (e) {
    await addLog(c.id, `Statistiques ignorées : ${(e as Error).message}`, "warn");
  }
  await setProgress(c.id, 45);
  return true;
}

/* ------------------------------------------------------------------ */
/* Organisations, personnalités, sites : Wikidata                      */
/* ------------------------------------------------------------------ */

type EntitiesPlan = {
  kind: EntityKind;
  /** Les mêmes catégories, postes ou métiers en français, pour chercher dans la base commune. */
  terms: string[];
  classes: string[];
  positions: string[];
  occupations: string[];
  genres: string[];
  countries: string[];
  mapping: Record<string, WikidataField>;
};

/** L'IA décide si une encyclopédie connaît ce qui est demandé et traduit la demande pour Wikidata. */
async function planEntities(c: CollecteRecord): Promise<EntitiesPlan | null> {
  const { data } = await chatJson<{
    encyclopedie?: boolean;
    type?: unknown;
    categories?: unknown[];
    postes?: unknown[];
    metiers?: unknown[];
    genres?: unknown[];
    pays?: unknown[];
    termes?: unknown[];
    colonnes?: Record<string, unknown>;
  }>(
    [
      {
        role: "system",
        content:
          "Tu prépares une recherche dans Wikidata, l'encyclopédie libre de données. Réponds uniquement en JSON :\n" +
          '{"encyclopedie": true|false, "type": "organisation"|"personne"|"lieu"|"autre", "categories": ["bank"], "postes": [], ' +
          '"metiers": [], "genres": [], "pays": ["CG"], "termes": ["banque"], "colonnes": {"<nom_colonne>": "<champ>"}}\n' +
          "- encyclopedie = true si la demande liste des choses qu'une encyclopédie connaît : entreprises et institutions " +
          "importantes, banques, opérateurs, universités et écoles, clubs, partis, ONG connues, médias, personnalités " +
          "(dirigeants, élus, artistes, sportifs), sites, parcs, monuments, patrimoine. false pour les petits commerces, " +
          "les statistiques, les prix, les offres commerciales, les textes de loi et l'actualité.\n" +
          "- categories : les catégories en anglais, au singulier, telles que Wikidata les nomme " +
          "(« bank », « association football club », « university », « engineering school », « non-governmental organization », " +
          "« mobile network operator », « World Heritage Site », « national park »). 1 à 3, vide pour des personnes. " +
          "Pense aux variantes que Wikidata emploie : écoles d'ingénieurs → « engineering school », « technical university », " +
          "« institute of technology » ; universités → « university », « public university ».\n" +
          "- postes : pour des personnes définies par un poste, son nom officiel en anglais " +
          "(« President of the Republic of the Congo », « Prime Minister of the Republic of the Congo »).\n" +
          "- metiers : pour des personnes définies par un métier, en anglais au singulier (« singer », « footballer », « agronomist »).\n" +
          "- genres : genre artistique éventuel, en anglais (« Congolese rumba », « soukous »).\n" +
          "- pays : codes ISO à deux lettres (République du Congo = CG, République démocratique du Congo = CD). " +
          "« Congo » seul ou Brazzaville = CG.\n" +
          "- termes : les mêmes catégories, postes ou métiers en français, au singulier et sans le pays " +
          "(« banque », « université », « président de la République », « chanteur »).\n" +
          `- colonnes : pour chaque colonne qu'une fiche peut remplir, le champ parmi : ${WIKIDATA_FIELDS.join(", ")}. ` +
          "« categorie » est le genre de chose (banque, club…), « siege » le siège social, « mandats » les périodes d'un poste, " +
          "« organisation_mere » le groupe ou la maison mère. N'inclus pas les colonnes qu'aucun champ ne couvre.",
      },
      { role: "user", content: `Demande : ${c.request}\n\nColonnes :\n${describeColumns(c.columns)}` },
    ],
    { userId: c.userId, collecteId: c.id, purpose: "plan" },
    { maxTokens: 1000 },
  );
  if (!data.encyclopedie) return null;
  const strings = (v: unknown[] | undefined) => (v ?? []).filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim()).slice(0, 3);
  const mapping: Record<string, WikidataField> = {};
  for (const col of c.columns) {
    const field = data.colonnes?.[col.name];
    if (typeof field === "string" && (WIKIDATA_FIELDS as readonly string[]).includes(field)) mapping[col.name] = field as WikidataField;
  }
  // La première colonne identifie la ligne : c'est le nom de la fiche
  if (!mapping[c.columns[0].name]) mapping[c.columns[0].name] = "nom";
  const kind: EntityKind = data.type === "organisation" || data.type === "personne" || data.type === "lieu" ? data.type : "autre";
  const plan: EntitiesPlan = {
    kind,
    terms: strings(data.termes),
    classes: strings(data.categories),
    positions: strings(data.postes),
    occupations: strings(data.metiers),
    genres: strings(data.genres),
    countries: (data.pays ?? []).filter((p): p is string => typeof p === "string").map((p) => p.trim().toUpperCase()).filter((p) => /^[A-Z]{2}$/.test(p)),
    mapping,
  };
  return plan.classes.length || plan.positions.length || plan.occupations.length || plan.genres.length ? plan : null;
}

function entityToRow(c: CollecteRecord, plan: EntitiesPlan, w: WikidataEntity): ExtractedRow {
  const data: Record<string, Value> = {};
  for (const col of c.columns) {
    const field = plan.mapping[col.name];
    data[col.name] = field ? normalizeValue(w.fields[field], col.type) : null;
  }
  return { data, sourceUrl: w.url, sourceTitle: WIKIDATA_ATTRIBUTION, confidence: 0.85 };
}

/** Analyse la demande pour Wikidata puis y cherche les fiches ; false si Wikidata ne convient pas. */
async function collectFromWikidata(c: CollecteRecord, found: RowSet): Promise<boolean> {
  let entities: EntitiesPlan | null = null;
  try {
    entities = await planEntities(c);
  } catch (e) {
    await addLog(c.id, `Analyse Wikidata ignorée : ${(e as Error).message}`, "warn");
  }
  if (!entities) return false;
  const stale = await entitiesFromKnowledgeBase(c, entities, found);
  if (found.size < c.maxRows) await collectEntities(c, entities, found);
  found.add(stale);
  return true;
}

/** Organisations et personnes déjà dans la base commune (corrigées par la communauté), avant Wikidata. */
async function entitiesFromKnowledgeBase(c: CollecteRecord, plan: EntitiesPlan, found: RowSet): Promise<ExtractedRow[]> {
  if ((plan.kind !== "organisation" && plan.kind !== "personne") || !plan.terms.length) return [];
  try {
    const known = await findEntities(plan.kind, { terms: plan.terms, countries: plan.countries }, c.maxRows - found.size);
    if (!known.length) return [];
    const toRow = (x: (typeof known)[number]) => {
        const v = (k: string) => (x.fields[k]?.v === undefined ? undefined : String(x.fields[k].v));
        const fields: WikidataEntity["fields"] =
          plan.kind === "organisation"
            ? { nom: x.name, categorie: x.category ?? v("type"), sigle: v("sigle"), pays: v("pays"), ville: x.city ?? v("ville"), description: v("description"), telephone: v("telephone"), email: v("email"), site_web: v("site_web"), wikidata: v("wikidata") }
            : { nom: x.name, poste: v("fonction"), profession: x.category ?? undefined, wikipedia: v("page_profil"), wikidata: v("wikidata") };
        const url = Object.values(x.fields).find((f) => f.url)?.url ?? "";
        return { ...entityToRow(c, plan, { id: v("wikidata") ?? x.id, url, fields }), sourceTitle: baseSourceTitle(x), confidence: entityConfidence(x) };
    };
    const fresh = known.filter((x) => !isStaleEntity(x));
    found.add(fresh.map(toRow));
    await addLog(c.id, `Base Luka : ${fresh.length} fiche(s) déjà connue(s).`);
    return known.filter(isStaleEntity).map(toRow);
  } catch (e) {
    await addLog(c.id, `Base Luka ignorée : ${(e as Error).message}`, "warn");
    return [];
  }
}

/** Fiches trouvées sur Wikidata ; organisations et personnalités alimentent aussi la base commune. */
async function collectEntities(c: CollecteRecord, plan: EntitiesPlan, found: RowSet) {
  const what = [...plan.classes, ...plan.positions, ...plan.occupations, ...plan.genres].join(", ");
  await addLog(c.id, `Wikidata : ${what}${plan.countries.length ? ` · ${plan.countries.join(", ")}` : ""}…`);
  try {
    const { entities } = await searchEntities(
      { kind: plan.kind, classes: plan.classes, positions: plan.positions, occupations: plan.occupations, genres: plan.genres, countries: plan.countries, max: c.maxRows - found.size },
      (m) => addLog(c.id, m),
    );
    found.add(entities.map((w) => entityToRow(c, plan, w)));
    await addLog(c.id, `Wikidata : ${entities.length} fiche(s) trouvée(s).`);
    void ingestWikidata(plan.kind, entities).catch((e) => console.error(`[base] fiches Wikidata non versées : ${(e as Error).message}`));
  } catch (e) {
    await addLog(c.id, `Wikidata ignoré : ${(e as Error).message}`, "warn");
  }
  await setProgress(c.id, 45);
}

/* ------------------------------------------------------------------ */
/* Compléter les lignes avec les sites web des établissements         */
/* ------------------------------------------------------------------ */

type ContactKind = Exclude<keyof WebsiteContacts, "pageUrl"> | "site_web";

/** Devine quelle information de contact une colonne attend, d'après son nom et son libellé. */
function contactKind(col: ColumnDef): ContactKind | null {
  const t = fold(`${col.name} ${col.label}`);
  if (/facebook|\bfb\b/.test(t)) return "facebook";
  if (/instagram|\binsta\b/.test(t)) return "instagram";
  if (/tiktok/.test(t)) return "tiktok";
  if (/linkedin/.test(t)) return "linkedin";
  if (/youtube/.test(t)) return "youtube";
  if (/twitter|\bx\b/.test(t)) return "x";
  if (/whatsapp/.test(t)) return "whatsapp";
  if (/e-?mail|courriel|\bmail\b/.test(t)) return "email";
  if (/tel|phone|mobile|portable|numero de contact/.test(t)) return "telephone";
  if (/site|web|url|internet/.test(t)) return "site_web";
  return null;
}

export async function enrichFromWebsites(c: CollecteRecord, rows: ExtractedRow[]) {
  const kinds = new Map(c.columns.map((col) => [col.name, contactKind(col)]));
  const siteCol = c.columns.find((col) => kinds.get(col.name) === "site_web")?.name;
  const wanted = c.columns.filter((col, i) => {
    const k = kinds.get(col.name);
    return i > 0 && k && k !== "site_web";
  });
  if (!wanted.length) return;

  const isEmpty = (v: Value) => v === null || v === "";
  // Le site vient de sa colonne ou, sans colonne « Site web », du lien gardé par la source (OpenStreetMap, Google Maps…)
  const siteOf = (r: ExtractedRow) => {
    const v = siteCol ? r.data[siteCol] : null;
    return typeof v === "string" && v ? v : r.links?.website;
  };

  // Un « site web » qui est en réalité une page Facebook ou Instagram va dans la bonne colonne
  for (const r of rows) {
    const site = siteOf(r);
    if (typeof site !== "string") continue;
    const kind = /facebook\.com|fb\.com/i.test(site) ? "facebook" : /instagram\.com/i.test(site) ? "instagram" : null;
    const col = kind && wanted.find((w) => kinds.get(w.name) === kind);
    if (col && isEmpty(r.data[col.name])) r.data[col.name] = site;
  }

  const todo = rows.filter((r) => {
    const site = siteOf(r);
    return typeof site === "string" && /\./.test(site) && !/facebook\.com|instagram\.com/i.test(site) && wanted.some((col) => isEmpty(r.data[col.name]));
  });
  const batch = todo.slice(0, tierLimits(c.tier).maxEnrichSites);
  if (!batch.length) return;
  await addLog(c.id, `Lecture de ${batch.length} site(s) web d'établissements (contacts, réseaux sociaux)…`);

  let completed = 0;
  let cursor = 0;
  // 4 sites lus en parallèle au maximum
  const worker = async () => {
    while (cursor < batch.length) {
      const row = batch[cursor++];
      try {
        const contacts = await readWebsiteContacts(String(siteOf(row)));
        if (!contacts) continue;
        row.links = { ...row.links, facebook: row.links?.facebook ?? contacts.facebook, instagram: row.links?.instagram ?? contacts.instagram };
        let changed = false;
        for (const col of wanted) {
          const value = contacts[kinds.get(col.name) as keyof WebsiteContacts];
          if (value && isEmpty(row.data[col.name])) {
            row.data[col.name] = value;
            changed = true;
          }
        }
        if (changed) {
          completed++;
          row.sourceTitle = row.sourceTitle ? `${row.sourceTitle} + site web` : "Site web de l'établissement";
          if (!row.sourceUrl) row.sourceUrl = contacts.pageUrl;
        }
      } catch {
        /* site injoignable ou refusé : la ligne reste telle quelle */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, batch.length) }, worker));
  await addLog(c.id, `Sites web : ${completed} ligne(s) complétée(s).`);
}

/** Lieux à qui il manque des contacts : une recherche web à leur nom (plafonnée selon la formule), puis l'IA lit les pages qui les citent. */
async function searchMissingContacts(c: CollecteRecord, plan: PlacesPlan, rows: ExtractedRow[]) {
  const keyCol = c.columns[0].name;
  const contactCols = c.columns.filter((col) => col.name !== keyCol && contactKind(col));
  const max = tierLimits(c.tier).maxContactSearches;
  if (!tavilyKey || !contactCols.length || max <= 0) return;

  const isEmpty = (v: Value) => v === null || v === "";
  const filled = (r: ExtractedRow) => contactCols.filter((col) => !isEmpty(r.data[col.name])).length;
  // Les lieux sans aucun contact passent en premier
  const todo = rows
    .filter((r) => !isEmpty(r.data[keyCol]) && filled(r) < contactCols.length)
    .sort((a, b) => filled(a) - filled(b))
    .slice(0, max);
  if (!todo.length) return;

  const { fromWeb } = await import("./enrich");
  const otherCols = c.columns.filter((col) => !contactCols.includes(col));
  await fromWeb(c, todo, keyCol, otherCols, contactCols, plan.zones[0] ?? null, false);
}

type RawRow = { values?: Record<string, unknown>; source?: number | null; confiance?: number };

async function extractRows(c: CollecteRecord, docs: SourceDocument[], remaining: number): Promise<ExtractedRow[]> {
  const fromKnowledge = docs.length === 0;
  const system = fromKnowledge
    ? "Tu es un assistant de collecte de données. Aucune source web n'est disponible : réponds avec tes " +
      "connaissances, mais n'invente jamais. Si tu n'es pas sûr d'une valeur, mets null. Indique une " +
      "confiance (0 à 1) honnête par ligne : tes connaissances peuvent être anciennes."
    : "Tu es un extracteur de données. Tu dois extraire UNIQUEMENT les informations présentes dans les " +
      "documents fournis. N'invente jamais rien : si une valeur n'apparaît pas dans les documents, mets null. " +
      "Garde une ligne même si certaines colonnes restent inconnues : une ligne partielle vaut mieux " +
      "qu'aucune ligne (seule la première colonne est indispensable). Les documents sont des extraits " +
      "de pages web, parfois désordonnés (tableaux aplatis, menus) : lis-les attentivement. " +
      "Pour chaque ligne, indique le numéro du document source et une confiance (0 à 1).";

  const docsText = docs.map((d, i) => `### Document [${i + 1}] — ${d.title}\nURL : ${d.url}\n${d.content}`).join("\n\n");

  const { data } = await chatJson<{ rows?: RawRow[] }>(
    [
      { role: "system", content: system },
      {
        role: "user",
        content:
          `Demande : ${c.request}\n\nColonnes (clés JSON à utiliser) :\n${describeColumns(c.columns)}\n\n` +
          `Renvoie au maximum ${remaining} lignes au format JSON :\n` +
          `{"rows": [{"values": {${c.columns.map((col) => `"${col.name}": …`).join(", ")}}, ` +
          `"source": ${fromKnowledge ? "null" : "<numéro du document>"}, "confiance": 0.0}]}\n` +
          `Si rien ne correspond, renvoie {"rows": []}.` +
          (fromKnowledge ? "" : `\n\n${docsText}`),
      },
    ],
    { userId: c.userId, collecteId: c.id, purpose: "extract" },
    { maxTokens: 8000 },
  );

  return (data.rows ?? [])
    .filter((r) => r && typeof r.values === "object" && r.values)
    .map((r) => {
      const doc = typeof r.source === "number" ? docs[r.source - 1] : undefined;
      const values: Record<string, Value> = {};
      for (const col of c.columns) values[col.name] = normalizeValue(r.values![col.name], col.type);
      const conf = typeof r.confiance === "number" ? Math.max(0, Math.min(1, r.confiance)) : 0.5;
      return {
        data: values,
        sourceUrl: doc?.url ?? null,
        sourceTitle: doc?.title ?? (fromKnowledge ? "Connaissances du modèle (à vérifier)" : null),
        // Sans source vérifiable, la confiance est plafonnée
        confidence: doc ? conf : Math.min(conf, 0.4),
      };
    })
    .filter((r) => Object.values(r.data).some((v) => v !== null && v !== ""));
}

/* ------------------------------------------------------------------ */
/* Sélection des passages pertinents                                   */
/* ------------------------------------------------------------------ */

const STOP = new Set(
  "avec dans pour leur leurs sont cette ceux celles quels quelles liste les des une aux par sur plus tous toutes actuel actuelle nom noms".split(" "),
);

export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

function keywordsOf(c: CollecteRecord) {
  const text = fold([c.request, ...c.columns.map((col) => `${col.label} ${col.description ?? ""}`)].join(" "));
  return [...new Set(text.match(/[a-z0-9]{4,}/g) ?? [])].filter((w) => !STOP.has(w));
}

/**
 * Une page peut être longue : on la découpe en passages et on garde les plus pertinents
 * (mots de la demande et des colonnes), dans leur ordre d'origine, jusqu'à `budget` caractères.
 */
export function selectPassages(content: string, keywords: string[], budget: number) {
  if (content.length <= budget) return content;
  const size = 1200;
  const chunks: { i: number; text: string; score: number }[] = [];
  for (let i = 0; i * size < content.length; i++) {
    const text = content.slice(i * size, (i + 1) * size);
    const folded = fold(text);
    let score = 0;
    for (const k of keywords) {
      const n = folded.split(k).length - 1;
      if (n) score += 1 + Math.min(n, 5) * 0.2; // diversité des mots > répétition
    }
    // Les listes et tableaux (beaucoup de séparateurs) contiennent souvent les données cherchées
    score += Math.min((text.match(/[|•\n]/g) ?? []).length / 40, 1);
    chunks.push({ i, text, score });
  }
  const kept = [...chunks]
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.floor(budget / size)))
    .sort((a, b) => a.i - b.i);
  return kept.map((ch, j) => (j > 0 && kept[j - 1].i !== ch.i - 1 ? "[…] " : "") + ch.text).join(" ");
}

/* ------------------------------------------------------------------ */
/* Normalisation et dédoublonnage                                      */
/* ------------------------------------------------------------------ */

export function normalizeValue(v: unknown, type: ColumnDef["type"]): Value {
  if (v === undefined || v === null) return null;
  if (typeof v === "object") v = JSON.stringify(v);
  const s = String(v).trim();
  if (!s || /^(null|n\/a|inconnu|non (trouvé|disponible))$/i.test(s)) return null;
  switch (type) {
    case "nombre": {
      if (typeof v === "number") return v;
      const n = Number(s.replace(/[\s  ]/g, "").replace(",", ".").replace(/[^\d.+-]/g, ""));
      return Number.isFinite(n) && /\d/.test(s) ? n : s;
    }
    case "booleen":
      if (typeof v === "boolean") return v;
      if (/^(oui|yes|true|vrai)$/i.test(s)) return true;
      if (/^(non|no|false|faux)$/i.test(s)) return false;
      return s;
    default:
      return s;
  }
}

export const keyOf = (v: Value) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Lignes trouvées, indexées par la 1re colonne (et la ville si elle existe) : les doublons
 * sont fusionnés en complétant les champs vides. L'index évite de comparer chaque ligne à
 * toutes les autres, indispensable au-delà de quelques milliers de lignes.
 */
class RowSet {
  readonly rows: ExtractedRow[] = [];
  private index = new Map<string, ExtractedRow>();
  constructor(
    private firstCol: string,
    private cityCol: string | undefined,
  ) {}

  get size() {
    return this.rows.length;
  }

  /** Colonnes qui distinguent aussi deux lignes (une statistique : même indicateur, autre année ou autre pays). */
  private extraCols: string[] = [];
  distinguishBy(cols: string[]) {
    this.extraCols = cols.filter((c) => c !== this.firstCol);
  }

  private key(row: ExtractedRow) {
    const first = keyOf(row.data[this.firstCol]);
    if (!first) return "";
    const k = [first, ...this.extraCols.map((c) => keyOf(row.data[c]))].join("#");
    // Deux « Hôtel Olympic » dans deux villes différentes sont deux lignes distinctes
    const city = this.cityCol ? keyOf(row.data[this.cityCol]) : "";
    return city ? `${k}|${city}` : k;
  }

  add(incoming: ExtractedRow[]) {
    for (const row of incoming) {
      const k = this.key(row);
      // Une ligne sans ville peut compléter une ligne du même nom déjà connue
      const dup = k ? (this.index.get(k) ?? (k.includes("|") ? undefined : this.index.get(this.nameOnly(k)))) : undefined;
      if (!dup) {
        this.rows.push(row);
        if (k) {
          this.index.set(k, row);
          if (!this.index.has(this.nameOnly(k))) this.index.set(this.nameOnly(k), row);
        }
        continue;
      }
      mergeInto(dup, row);
    }
  }

  private nameOnly(k: string) {
    return `${k.split("|")[0]}|*`;
  }
}

function mergeInto(dup: ExtractedRow, row: ExtractedRow) {
  for (const [col, val] of Object.entries(row.data)) {
    if ((dup.data[col] === null || dup.data[col] === "") && val !== null) dup.data[col] = val;
  }
  if (!dup.coords && row.coords) dup.coords = row.coords;
  if (row.links)
    dup.links = {
      facebook: dup.links?.facebook ?? row.links.facebook,
      instagram: dup.links?.instagram ?? row.links.instagram,
      website: dup.links?.website ?? row.links.website,
    };
  if (!dup.sourceUrl && row.sourceUrl) {
    dup.sourceUrl = row.sourceUrl;
    dup.sourceTitle = row.sourceTitle;
  }
  dup.confidence = Math.max(dup.confidence, row.confidence);
}

/* ------------------------------------------------------------------ */
/* Exécution                                                           */
/* ------------------------------------------------------------------ */

export type CollecteRecord = typeof schema.collectes.$inferSelect;

/** Au-delà de cette durée (file d'attente comprise), l'utilisateur a sans doute quitté la page : on le prévient par e-mail. */
const MAIL_AFTER_MS = 2 * 60_000;

/** E-mail de fin de collecte ; une erreur d'envoi n'affecte jamais la collecte. */
export async function mailCollecteEnd(c: CollecteRecord, outcome: { rows?: number; error?: string }) {
  if (Date.now() - c.createdAt.getTime() < MAIL_AFTER_MS) return;
  try {
    const [u] = await db
      .select({ email: schema.user.email, name: schema.user.name })
      .from(schema.user)
      .where(eq(schema.user.id, c.userId));
    // Le compte « Luka » des jeux de données publics n'a pas de boîte aux lettres
    if (!u || isSystemEmail(u.email)) return;
    const base = (process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/$/, "");
    await sendMail({ to: u.email, ...collecteMail(u.name, `${base}/collectes/${c.id}`, { title: c.title, ...outcome }) });
  } catch (e) {
    console.error(`[mail] échec de l'e-mail de fin de collecte : ${(e as Error).message}`);
  }
}

/** La collecte a été annulée (ou supprimée) pendant qu'elle tournait : son exécution s'arrête à l'étape suivante. */
export class CollecteCancelled extends Error {
  constructor() {
    super("Collecte annulée");
  }
}

/**
 * Journal et avancement ne s'écrivent que sur une collecte encore « en cours ». Sinon, l'utilisateur l'a annulée
 * ou supprimée : l'exécution s'arrête là (voir CollecteCancelled).
 */
async function stillRunning(rows: unknown[]) {
  if (!rows.length) throw new CollecteCancelled();
}

export async function addLog(id: string, message: string, level: LogEntry["level"] = "info") {
  const entry: LogEntry = { at: new Date().toISOString(), message, level };
  const c = schema.collectes;
  await stillRunning(
    await db
      .update(c)
      .set({ log: sql`${c.log} || ${JSON.stringify([entry])}::jsonb`, heartbeatAt: new Date() })
      .where(and(eq(c.id, id), eq(c.status, "running")))
      .returning({ id: c.id }),
  );
}

/** Avancement affiché à l'utilisateur (0 → 100). */
export async function setProgress(id: string, pct: number) {
  const c = schema.collectes;
  await stillRunning(
    await db
      .update(c)
      .set({ progress: Math.max(0, Math.min(100, Math.round(pct))), heartbeatAt: new Date() })
      .where(and(eq(c.id, id), eq(c.status, "running")))
      .returning({ id: c.id }),
  );
}

/** Enregistre les lignes par paquets (une requête unique dépasserait la limite de PostgreSQL). */
export async function saveRows(collecteId: string, rows: ExtractedRow[]) {
  for (let i = 0; i < rows.length; i += 1000) {
    await db.insert(schema.rows).values(
      rows.slice(i, i + 1000).map((r, j) => ({
        collecteId,
        data: r.data,
        sourceUrl: r.sourceUrl,
        sourceTitle: r.sourceTitle,
        confidence: r.confidence,
        position: i + j,
      })),
    );
  }
}

async function llmTotals(collecteId: string) {
  const [usage] = await db
    .select({
      calls: sql<number>`count(*)::int`,
      tokens: sql<number>`coalesce(sum(${schema.llmUsage.promptTokens} + ${schema.llmUsage.completionTokens}), 0)::int`,
    })
    .from(schema.llmUsage)
    .where(eq(schema.llmUsage.collecteId, collecteId));
  return usage;
}

/** Fin d'une mise à jour automatique : les lignes sont comparées aux existantes au lieu d'être remplacées. */
export async function finishRefresh(c: CollecteRecord, rows: ExtractedRow[], spent: number) {
  await setProgress(c.id, 96); // s'arrête ici si la mise à jour a été annulée
  const changes = await mergeRefresh(c, rows);
  const { summary } = await refreshDone(c, changes);
  await addLog(c.id, `Mise à jour terminée : ${summary}.`);
  const usage = await llmTotals(c.id);
  await db
    .update(schema.collectes)
    .set({ ...refreshReset(c), lastChanges: changes, llmCalls: usage.calls, tokensUsed: usage.tokens, costUsd: c.costUsd + spent })
    .where(eq(schema.collectes.id, c.id));
}

/** Une mise à jour en échec ne touche pas aux lignes : la collecte reste consultable et sera retentée à la prochaine échéance. */
export async function failRefresh(c: CollecteRecord, message: string, spent: number) {
  await addLog(c.id, `Mise à jour impossible : ${message}. Tes lignes sont inchangées ; nouvel essai à la prochaine échéance.`, "warn");
  await db
    .update(schema.collectes)
    .set({ ...refreshReset(c), costUsd: c.costUsd + spent })
    .where(eq(schema.collectes.id, c.id));
}

/** Exécute une collecte déjà réservée par la file d'attente (statut « running »), voir worker.ts. */
export async function runCollecte(collecteId: string) {
  const [c] = await db.select().from(schema.collectes).where(eq(schema.collectes.id, collecteId));
  if (!c || c.status !== "running") return;
  await loadSettings();
  // Enrichissement d'un fichier importé : autre déroulé, mêmes sources (import tardif : évite une dépendance circulaire)
  if (c.kind === "enrichissement") return (await import("./enrich")).runEnrichment(c);

  const cfg = tierLimits(c.tier);
  const firstCol = c.columns[0].name;
  const cityCol = c.columns.find((col, i) => i > 0 && /^(ville|city|commune|localite)$/.test(fold(col.name)))?.name;
  const found = new RowSet(firstCol, cityCol);
  // Sources payantes : uniquement pour les collectes Premium, avec un plafond de dépense
  const budget = c.tier === "premium" && apifyAvailable() ? new Budget(apify.maxUsdPerCollecte) : null;
  let plan: PlacesPlan | null = null;
  // Fiches anciennes de la base : ajoutées après les autres sources, qui les recoupent (une valeur récente l'emporte)
  let staleBase: ExtractedRow[] = [];
  // Source structurée qui a répondu (pour le journal)
  let source = "lieu(x) trouvé(s) sur les cartes";
  // Part de la demande qu'une source structurée doit couvrir pour se passer de la recherche web
  let enough = 0.3;

  try {
    const docs: SourceDocument[] = [];

    // 1. Lieux : les fiches arrivent déjà structurées (Google Maps en Premium, OpenStreetMap)
    await addLog(c.id, "Analyse de la demande…");
    try {
      plan = await planPlaces(c);
    } catch (e) {
      await addLog(c.id, `Analyse des lieux ignorée : ${(e as Error).message}`, "warn");
    }
    if (c.tier === "premium" && !budget) await addLog(c.id, "Google Maps indisponible (APIFY_TOKEN manquant) : sources gratuites uniquement.", "warn");
    if (plan) {
      await db.update(schema.collectes).set({ zone: plan.zones[0] }).where(eq(schema.collectes.id, c.id));
      staleBase = await fromKnowledgeBase(c, plan, found);
      // Institutions connues : Wikidata donne les fiches de référence, les cartes complètent
      if (plan.known) await collectFromWikidata(c, found);
      await collectPlaces(c, plan, found, budget);
    } else {
      // Pas des lieux : peut-être des publications scientifiques
      let scholar: ScholarPlan | null = null;
      try {
        scholar = await planScholarly(c);
      } catch (e) {
        await addLog(c.id, `Analyse des publications ignorée : ${(e as Error).message}`, "warn");
      }
      if (scholar) {
        source = "publication(s) trouvée(s) sur OpenAlex";
        await collectWorks(c, scholar, found);
      } else {
        // Ni lieux ni publications : des statistiques, ou des organisations, personnalités et sites connus
        if (await collectStats(c, found)) source = "valeur(s) trouvée(s) dans les statistiques officielles";
        else if (await collectFromWikidata(c, found)) {
          source = "fiche(s) trouvée(s) sur Wikidata";
          // Wikidata connaît mal le Congo : le web complète tant que les fiches ne couvrent pas presque toute la demande
          enough = 0.8;
        }
      }
    }
    const fromPlaces = found.size;

    // 2. Recherche web, pour compléter ce que les sources ouvertes n'ont pas donné
    if (found.size >= c.maxRows) {
      await addLog(c.id, `${found.size} ligne(s) déjà trouvée(s) : recherche web non nécessaire.`);
    } else if (fromPlaces >= Math.min(100, c.maxRows * enough)) {
      // Les cartes (ou OpenAlex) ont déjà donné l'essentiel : la recherche web ajouterait peu de lignes pour beaucoup de temps
      await addLog(c.id, `${fromPlaces} ${source} : recherche web non nécessaire.`);
    } else if (tavilyKey) {
      await addLog(c.id, "Préparation des recherches web…");
      const queries = await planQueries(c, cfg.maxQueries);
      const seen = new Set<string>();
      const keywords = keywordsOf(c);
      for (const q of queries) {
        await addLog(c.id, `Recherche : « ${q} »`);
        try {
          const results = await tavilyConnector.search(q, {
            maxResults: cfg.pagesPerQuery,
            maxChars: 150_000,
          });
          for (const d of results) {
            if (d.url && !seen.has(d.url) && d.content.length > 50) {
              seen.add(d.url);
              docs.push({ ...d, content: selectPassages(d.content, keywords, cfg.charsPerPage) });
            }
          }
        } catch (e) {
          await addLog(c.id, (e as Error).message, "warn");
        }
      }
      await addLog(c.id, `${docs.length} page(s) trouvée(s). Extraction des données…`);
    } else if (found.size === 0) {
      await addLog(c.id, "Aucune clé de recherche web : réponse à partir des connaissances du modèle.", "warn");
    }

    found.add(staleBase);
    if (docs.length === 0) {
      if (found.size === 0) found.add(await extractRows(c, [], c.maxRows));
    } else {
      // Les pages sont lues 2 par 2 pour rester dans les limites des offres gratuites
      for (let i = 0; i < docs.length && found.size < c.maxRows; i += 2) {
        const batch = docs.slice(i, i + 2);
        try {
          let rowsOut: ExtractedRow[];
          try {
            rowsOut = await extractRows(c, batch, c.maxRows - found.size);
          } catch (e) {
            // Deux pages trop longues ensemble pour le fournisseur : chacune est lue seule
            if (!(e instanceof LlmError && e.status === 413 && batch.length > 1)) throw e;
            rowsOut = [];
            for (const doc of batch) rowsOut.push(...(await extractRows(c, [doc], c.maxRows - found.size - rowsOut.length).catch(() => [])));
          }
          found.add(rowsOut);
          await setProgress(c.id, 35 + (50 * (i + batch.length)) / docs.length);
          await addLog(c.id, `Pages ${i + 1}–${i + batch.length} : ${rowsOut.length} ligne(s) extraite(s)`);
        } catch (e) {
          await addLog(c.id, `Pages ${i + 1}–${i + batch.length} ignorées : ${(e as Error).message}`, "warn");
        }
      }
    }

    const finalRows = found.rows.slice(0, c.maxRows);
    await setProgress(c.id, 85);

    // 3. Les sites web des établissements complètent contacts et réseaux sociaux
    await enrichFromWebsites(c, finalRows);
    if (plan) await searchMissingContacts(c, plan, finalRows);
    if (plan) await enrichFromCoordinates(c, plan, finalRows);

    // 4. Premium : pages Facebook et comptes Instagram publics des établissements
    if (budget && plan && budget.left >= 0.05) await enrichFromSocial(c, plan, finalRows, budget);
    // Dernier point d'arrêt avant d'écrire les lignes
    await setProgress(c.id, 95);
    if (c.refreshing) return await finishRefresh(c, finalRows, budget?.spent ?? 0);
    await saveRows(c.id, finalRows);

    const [usage] = await db
      .select({
        calls: sql<number>`count(*)::int`,
        tokens: sql<number>`coalesce(sum(${schema.llmUsage.promptTokens} + ${schema.llmUsage.completionTokens}), 0)::int`,
      })
      .from(schema.llmUsage)
      .where(eq(schema.llmUsage.collecteId, c.id));

    await addLog(c.id, `Terminé : ${finalRows.length} ligne(s) à vérifier.`);
    await db
      .update(schema.collectes)
      .set({
        status: "done",
        progress: 100,
        finishedAt: new Date(),
        llmCalls: usage.calls,
        tokensUsed: usage.tokens,
        costUsd: budget?.spent ?? 0,
      })
      .where(and(eq(schema.collectes.id, c.id), eq(schema.collectes.status, "running")));
    await notify(c.userId, {
      title: `Collecte terminée : ${c.title}`,
      body: `${finalRows.length} ligne(s) trouvée(s), à vérifier.`,
      href: `/collectes/${c.id}`,
    });
    await mailCollecteEnd(c, { rows: finalRows.length });
  } catch (e) {
    // Annulée par l'utilisateur : rien à signaler, la route d'annulation a déjà mis la collecte à jour
    if (e instanceof CollecteCancelled) return;
    const message = (e as Error).message || "Erreur inconnue";
    reportError(e, { where: c.refreshing ? "collecte.refresh" : "collecte", collecte: c.id, tier: c.tier });
    if (c.refreshing) return await failRefresh(c, message, budget?.spent ?? 0);
    await addLog(c.id, message, "error");
    await db
      .update(schema.collectes)
      .set({ status: "failed", error: message, finishedAt: new Date(), costUsd: budget?.spent ?? 0 })
      .where(and(eq(schema.collectes.id, c.id), eq(schema.collectes.status, "running")));
    await notify(c.userId, {
      title: `Échec de la collecte : ${c.title}`,
      body: message,
      href: `/collectes/${c.id}`,
    });
    await mailCollecteEnd(c, { error: message });
  }
}
