import { openData } from "../config";

/**
 * Wikidata (données sous licence CC0) : organisations, institutions, personnalités publiques, sites, œuvres…
 * Une requête SPARQL par collecte, sans clé et sans IA : la demande est traduite en catégories (« bank »),
 * postes (« President of the Republic of the Congo »), métiers et genres, résolus en identifiants Wikidata.
 */

export const WIKIDATA_ATTRIBUTION = "Wikidata (licence CC0)";

/** Champs qu'une fiche Wikidata peut remplir dans une collecte. */
export const WIKIDATA_FIELDS = [
  "nom",
  "description",
  "categorie",
  "pays",
  "ville",
  "siege",
  "date_creation",
  "site_web",
  "sigle",
  "nom_officiel",
  "telephone",
  "email",
  "latitude",
  "longitude",
  "organisation_mere",
  "naissance",
  "deces",
  "poste",
  "mandats",
  "debut",
  "fin",
  "parti",
  "profession",
  "genre",
  "wikipedia",
  "wikidata",
] as const;
export type WikidataField = (typeof WIKIDATA_FIELDS)[number];

export type EntityKind = "organisation" | "personne" | "lieu" | "autre";

export type EntityQuery = {
  kind: EntityKind;
  /** Catégories (en anglais) dont les fiches sont des exemples : « bank », « association football club »… */
  classes: string[];
  /** Postes occupés (personnes) : « President of the Republic of the Congo »… */
  positions: string[];
  /** Métiers (personnes) : « singer », « agronomist »… */
  occupations: string[];
  /** Genres (artistes, œuvres) : « Congolese rumba »… */
  genres: string[];
  /** Codes ISO des pays (CG, CD…). */
  countries: string[];
  max: number;
};

export type WikidataEntity = {
  id: string;
  url: string;
  fields: Partial<Record<WikidataField, string>>;
};

const SPARQL = "https://query.wikidata.org/sparql";
const API = "https://www.wikidata.org/w/api.php";
const headers = () => ({
  "User-Agent": openData.userAgent,
  Accept: "application/sparql-results+json",
});

const resolved = new Map<string, string[]>();

/** Un libellé (en anglais) → identifiants Wikidata les plus probables, sans les pages d'homonymie. */
async function resolve(label: string): Promise<string[]> {
  const key = label.trim().toLowerCase();
  if (!key) return [];
  if (resolved.has(key)) return resolved.get(key)!;
  const params = new URLSearchParams({
    action: "wbsearchentities",
    search: key,
    language: "en",
    type: "item",
    limit: "5",
    format: "json",
  });
  const res = await fetch(`${API}?${params}`, {
    headers: headers(),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Wikidata a répondu ${res.status}`);
  const data = (await res.json()) as {
    search?: { id: string; label?: string; description?: string }[];
  };
  const ids = (data.search ?? [])
    .filter(
      (r) => !/disambiguation|homonymie|wikimedia/i.test(r.description ?? ""),
    )
    // Le libellé exact d'abord : « bank » doit donner la banque, pas une œuvre qui s'appelle « Bank »
    .sort(
      (a, b) =>
        Number((b.label ?? "").toLowerCase() === key) -
        Number((a.label ?? "").toLowerCase() === key),
    )
    .slice(0, 2)
    .map((r) => r.id);
  resolved.set(key, ids);
  return ids;
}

const values = (v: string, ids: string[]) =>
  `VALUES ?${v} { ${ids.map((id) => `wd:${id}`).join(" ")} }`;
const isoValues = (codes: string[]) =>
  `VALUES ?iso { ${codes.map((c) => `"${c}"`).join(" ")} }`;

function buildQuery(
  q: EntityQuery,
  ids: {
    classes: string[];
    positions: string[];
    occupations: string[];
    genres: string[];
  },
): string | null {
  const countries = q.countries.filter((c) => /^[A-Z]{2}$/.test(c));
  const where: string[] = [];
  const person =
    q.kind === "personne" ||
    ids.positions.length > 0 ||
    ids.occupations.length > 0;
  if (ids.positions.length) {
    // Le poste suffit à situer la personne : pas de filtre de pays
    where.push(
      values("pos", ids.positions),
      "?item p:P39 ?st . ?st ps:P39 ?pos .",
      "OPTIONAL { ?st pq:P580 ?debut . }",
      "OPTIONAL { ?st pq:P582 ?fin . }",
    );
  } else if (person) {
    where.push("?item wdt:P31 wd:Q5 .");
    if (ids.occupations.length)
      where.push(values("occ", ids.occupations), "?item wdt:P106 ?occ .");
    if (ids.genres.length)
      where.push(values("gen", ids.genres), "?item wdt:P136 ?gen .");
    if (!ids.occupations.length && !ids.genres.length) return null;
    if (countries.length)
      where.push(
        isoValues(countries),
        "?country wdt:P297 ?iso .",
        "?item wdt:P27 ?country .",
      );
  } else {
    if (!ids.classes.length && !ids.genres.length) return null;
    // Une catégorie peut aussi être un classement (patrimoine mondial de l'UNESCO…) ; sous-catégories sur un niveau,
    // bien plus léger pour le serveur public
    if (ids.classes.length)
      where.push(
        values("class", ids.classes),
        "?item (wdt:P31/wdt:P279?)|wdt:P1435 ?class .",
      );
    if (ids.genres.length)
      where.push(values("gen", ids.genres), "?item wdt:P136 ?gen .");
    // Sans pays, la liste serait mondiale et sans fin : on l'exige pour les organisations et les lieux
    if (!countries.length) return null;
    where.push(
      isoValues(countries),
      "?country wdt:P297 ?iso .",
      "{ ?item wdt:P17 ?country . } UNION { ?item wdt:P159/wdt:P17 ?country . } UNION { ?item wdt:P131/wdt:P17 ?country . }",
    );
  }
  const optional = [
    "OPTIONAL { ?item wdt:P17 ?pays . }",
    "OPTIONAL { ?item wdt:P27 ?nationalite . }",
    "OPTIONAL { ?item wdt:P131 ?ville . }",
    "OPTIONAL { ?item wdt:P159 ?siege . }",
    "OPTIONAL { ?item wdt:P571 ?creation . }",
    "OPTIONAL { ?item wdt:P856 ?site . }",
    "OPTIONAL { ?item wdt:P1813 ?sigle . }",
    "OPTIONAL { ?item wdt:P1448 ?nomOfficiel . }",
    "OPTIONAL { ?item wdt:P625 ?coord . }",
    "OPTIONAL { ?item wdt:P749 ?mere . }",
    "OPTIONAL { ?item wdt:P31 ?categorie . }",
    "OPTIONAL { ?item wdt:P136 ?genre . }",
    ...(person
      ? [
          "OPTIONAL { ?item wdt:P569 ?naissance . }",
          "OPTIONAL { ?item wdt:P570 ?deces . }",
          "OPTIONAL { ?item wdt:P102 ?parti . }",
          "OPTIONAL { ?item wdt:P106 ?profession . }",
        ]
      : [
          "OPTIONAL { ?item wdt:P1329 ?telephone . }",
          "OPTIONAL { ?item wdt:P968 ?email . }",
        ]),
    "OPTIONAL { ?wp schema:about ?item ; schema:isPartOf <https://fr.wikipedia.org/> . }",
  ];
  const vars = [
    "?item",
    "?itemLabel",
    "?itemDescription",
    "?paysLabel",
    "?nationaliteLabel",
    "?villeLabel",
    "?siegeLabel",
    "?creation",
    "?site",
    "?sigle",
    "?nomOfficiel",
    "?coord",
    "?mereLabel",
    "?categorieLabel",
    "?genreLabel",
    "?wp",
    ...(ids.positions.length ? ["?posLabel", "?debut", "?fin"] : []),
    ...(person
      ? ["?naissance", "?deces", "?partiLabel", "?professionLabel"]
      : ["?telephone", "?email"]),
  ];
  return (
    `SELECT ${vars.join(" ")} WHERE {\n  { SELECT DISTINCT ?item ${ids.positions.length ? "?pos ?st " : ""}WHERE {\n    ${where.join("\n    ")}\n  } LIMIT ${Math.min(q.max * 2, 1000)} }\n` +
    `  ${ids.positions.length ? "OPTIONAL { ?st pq:P580 ?debut . }\n  OPTIONAL { ?st pq:P582 ?fin . }\n  " : ""}${optional.join("\n  ")}\n` +
    '  SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,en". }\n}'
  );
}

type Binding = Record<string, { value: string } | undefined>;
const day = (v?: string) =>
  v ? v.replace(/T.*$/, "").replace(/^\+/, "") : undefined;
const isLabel = (v?: string) => (v && !/^Q\d+$/.test(v) ? v : undefined);

/** Fiches Wikidata correspondant à la demande (une ligne par fiche ; valeurs multiples réunies). */
export async function searchEntities(
  q: EntityQuery,
  onLog?: (m: string) => Promise<unknown> | void,
): Promise<{ entities: WikidataEntity[]; matched: string[] }> {
  const all = async (labels: string[]) => [
    ...new Set((await Promise.all(labels.slice(0, 4).map(resolve))).flat()),
  ];
  const ids = {
    classes: await all(q.classes),
    positions: await all(q.positions),
    occupations: await all(q.occupations),
    genres: await all(q.genres),
  };
  const matched = Object.values(ids).flat();
  const query = buildQuery(q, ids);
  if (!query) return { entities: [], matched };
  await onLog?.(
    `Wikidata : ${matched.length} catégorie(s) reconnue(s) (${matched.join(", ")})…`,
  );

  // Le serveur public limite le temps de calcul par minute et sature parfois : deux nouveaux essais au plus
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(SPARQL, {
      method: "POST",
      headers: {
        ...headers(),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ query, format: "json" }),
      signal: AbortSignal.timeout(65_000),
    });
    // 429 : limite de calcul atteinte ; 502-504 : serveur public surchargé, souvent pour quelques secondes
    if (![429, 502, 503, 504].includes(res.status) || attempt >= 2) break;
    const wait = Math.min(Number(res.headers.get("retry-after")) || (res.status === 429 ? 30 : 5 * (attempt + 1)), 60);
    await onLog?.(`Wikidata très sollicité : nouvel essai dans ${wait} s…`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  if (!res.ok)
    throw new Error(
      `Wikidata a répondu ${res.status}${res.status === 500 ? " (requête trop lourde)" : ""}`,
    );
  const rows = ((await res.json()) as { results: { bindings: Binding[] } })
    .results.bindings;

  // Une fiche peut revenir sur plusieurs lignes (plusieurs catégories, mandats…) : on réunit les valeurs
  const byId = new Map<string, Map<WikidataField, Set<string>>>();
  const put = (
    m: Map<WikidataField, Set<string>>,
    f: WikidataField,
    v?: string,
  ) => {
    if (!v) return;
    if (!m.has(f)) m.set(f, new Set());
    m.get(f)!.add(v);
  };
  for (const b of rows) {
    const url = b.item?.value;
    if (!url) continue;
    const id = url.split("/").pop()!;
    const name = isLabel(b.itemLabel?.value);
    if (!name) continue; // pas de libellé en français ni en anglais : fiche trop pauvre
    if (!byId.has(id)) byId.set(id, new Map());
    const m = byId.get(id)!;
    put(m, "nom", name);
    put(m, "description", b.itemDescription?.value);
    put(m, "categorie", isLabel(b.categorieLabel?.value));
    put(
      m,
      "pays",
      isLabel(b.paysLabel?.value) ?? isLabel(b.nationaliteLabel?.value),
    );
    put(m, "ville", isLabel(b.villeLabel?.value));
    put(m, "siege", isLabel(b.siegeLabel?.value));
    put(m, "date_creation", day(b.creation?.value));
    put(m, "site_web", b.site?.value);
    put(m, "sigle", b.sigle?.value);
    put(m, "nom_officiel", b.nomOfficiel?.value);
    put(m, "organisation_mere", isLabel(b.mereLabel?.value));
    put(m, "genre", isLabel(b.genreLabel?.value));
    put(m, "telephone", b.telephone?.value);
    put(m, "email", b.email?.value?.replace(/^mailto:/, ""));
    put(m, "naissance", day(b.naissance?.value));
    put(m, "deces", day(b.deces?.value));
    put(m, "parti", isLabel(b.partiLabel?.value));
    put(m, "profession", isLabel(b.professionLabel?.value));
    put(m, "poste", isLabel(b.posLabel?.value));
    if (b.debut?.value || b.fin?.value) {
      put(m, "debut", day(b.debut?.value));
      put(m, "fin", day(b.fin?.value));
      put(
        m,
        "mandats",
        `${day(b.debut?.value)?.slice(0, 4) ?? "?"}–${day(b.fin?.value)?.slice(0, 4) ?? ""}`,
      );
    }
    put(m, "wikipedia", b.wp?.value);
    const coord = b.coord?.value.match(/Point\(([-\d.]+) ([-\d.]+)\)/);
    if (coord) {
      put(m, "longitude", coord[1]);
      put(m, "latitude", coord[2]);
    }
  }
  const entities: WikidataEntity[] = [...byId.entries()].map(([id, m]) => {
    const fields: WikidataEntity["fields"] = {
      wikidata: `https://www.wikidata.org/wiki/${id}`,
    };
    for (const [f, set] of m) {
      const list = [...set];
      // Un seul nom, une seule position, des dates de mandat lisibles ; le reste en liste
      const sorted =
        f === "mandats" || f === "debut" || f === "fin" ? list.sort() : list;
      // Premier mandat et fin du dernier (vide s'il est en cours) ; les autres valeurs en liste
      if (f === "debut") fields[f] = sorted[0];
      else if (f === "fin")
        fields[f] =
          m.get("mandats") &&
          [...m.get("mandats")!].some((x) => x.endsWith("–"))
            ? undefined
            : sorted.at(-1);
      else
        fields[f] = [
          "nom",
          "latitude",
          "longitude",
          "naissance",
          "deces",
          "date_creation",
        ].includes(f)
          ? sorted[0]
          : sorted.slice(0, 6).join(", ");
    }
    return { id, url: fields.wikipedia ?? fields.wikidata!, fields };
  });
  // Les fiches les plus complètes d'abord : ce sont en général les plus connues
  entities.sort(
    (a, b) => Object.keys(b.fields).length - Object.keys(a.fields).length,
  );
  return { entities: entities.slice(0, q.max), matched };
}

export type WikidataStatus = {
  /** Absente de Wikidata (supprimée) : à signaler. */
  missing: boolean;
  label?: string;
  /** Date de dissolution ou de fermeture (P576), pour une organisation. */
  dissolved?: string;
  fields: Partial<Record<"sigle" | "site_web" | "telephone" | "email", string>>;
};

type Claim = { rank?: string; mainsnak?: { datavalue?: { value?: unknown } } };

/** Valeur de la déclaration retenue (rang « préféré » d'abord, jamais « obsolète »). */
function claimValue(claims: Record<string, Claim[]> | undefined, prop: string): unknown {
  const list = (claims?.[prop] ?? []).filter((c) => c.rank !== "deprecated");
  return (list.find((c) => c.rank === "preferred") ?? list[0])?.mainsnak?.datavalue?.value;
}

/** État actuel de fiches Wikidata connues par leur identifiant (50 au plus par appel), pour la revérification de nuit. */
export async function wikidataStatus(ids: string[]): Promise<Map<string, WikidataStatus>> {
  const valid = [...new Set(ids.map((id) => id.trim().toUpperCase()).filter((id) => /^Q\d+$/.test(id)))].slice(0, 50);
  const out = new Map<string, WikidataStatus>();
  if (!valid.length) return out;
  type Answer = {
    error?: { code?: string; id?: string };
    entities?: Record<string, { id?: string; missing?: string; labels?: Record<string, { value: string }>; claims?: Record<string, Claim[]> }>;
  };
  let asked = valid;
  let data: Answer = {};
  // Un identifiant supprimé fait échouer toute la demande : il est noté absent et la demande repart sans lui
  for (let attempt = 0; asked.length && attempt < 10; attempt++) {
    const params = new URLSearchParams({ action: "wbgetentities", ids: asked.join("|"), props: "labels|claims", languages: "fr|en", format: "json" });
    const res = await fetch(`https://www.wikidata.org/w/api.php?${params}`, { headers: { "User-Agent": openData.userAgent }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Wikidata a répondu ${res.status}`);
    data = (await res.json()) as Answer;
    const bad = data.error?.code === "no-such-entity" ? data.error.id?.toUpperCase() : undefined;
    if (!bad || !asked.includes(bad)) break;
    out.set(bad, { missing: true, fields: {} });
    asked = asked.filter((id) => id !== bad);
    data = {};
  }
  if (data.error) throw new Error(`Wikidata : ${data.error.code ?? "erreur"}`);
  for (const id of asked) {
    const x = data.entities?.[id];
    if (!x) continue;
    if (x.missing !== undefined) {
      out.set(id, { missing: true, fields: {} });
      continue;
    }
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    const sigle = claimValue(x.claims, "P1813") as { text?: string } | undefined;
    const dissolved = claimValue(x.claims, "P576") as { time?: string } | undefined;
    out.set(id, {
      missing: false,
      label: x.labels?.fr?.value ?? x.labels?.en?.value,
      dissolved: dissolved?.time ? day(dissolved.time) : undefined,
      fields: {
        sigle: str(sigle?.text),
        site_web: str(claimValue(x.claims, "P856")),
        telephone: str(claimValue(x.claims, "P1329")),
        email: str(claimValue(x.claims, "P968"))?.replace(/^mailto:/, ""),
      },
    });
  }
  return out;
}
