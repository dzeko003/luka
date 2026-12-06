import { openData } from "../config";

/**
 * Statistiques officielles : Banque mondiale (indicateurs du développement, CC BY 4.0) et OMS (Observatoire
 * mondial de la santé), sans clé ; FAO (FAOSTAT : production agricole et animale) avec un compte gratuit
 * (FAOSTAT_USER, FAOSTAT_PASSWORD). La demande est traduite en thèmes et en produits ; les indicateurs les plus
 * proches sont choisis dans les catalogues, puis leurs valeurs par pays et par année sont lues directement.
 */

export const WORLD_BANK_ATTRIBUTION = "Banque mondiale (CC BY 4.0)";
export const WHO_ATTRIBUTION = "OMS, Observatoire mondial de la santé";
export const FAO_ATTRIBUTION = "FAO (FAOSTAT)";

/** Champs qu'une valeur statistique peut remplir dans une collecte. */
export const STAT_FIELDS = ["indicateur", "valeur", "annee", "pays", "unite", "code", "source"] as const;
export type StatField = (typeof STAT_FIELDS)[number];

export type StatQuery = {
  /** Thèmes en anglais (« total population », « malaria incidence »), comparés aux noms des indicateurs. */
  themes: string[];
  /** Codes d'indicateurs Banque mondiale proposés (SP.POP.TOTL…), gardés seulement s'ils existent. */
  codes: string[];
  /** Codes ISO à deux lettres. */
  countries: string[];
  from?: number | null;
  to?: number | null;
  /** Produits agricoles ou animaux, en anglais (« cassava », « cattle ») : production lue dans FAOSTAT. */
  products?: string[];
  /** Mesures FAOSTAT voulues pour ces produits (production par défaut). */
  measures?: FaoMeasure[];
  /** Seulement la valeur la plus récente de chaque indicateur et pays. */
  latestOnly: boolean;
  max: number;
};

export type StatValue = { fields: Partial<Record<StatField, string | number>>; url: string; source: string };
type Indicator = { code: string; name: string; unit?: string; source: "wb" | "who" };

/** Mesures de la production agricole et animale (domaine QCL de FAOSTAT) et leurs codes d'élément. */
export const FAO_MEASURES = { production: "2510", superficie: "2312", rendement: "2413", cheptel: "2111", abattus: "2313" } as const;
export type FaoMeasure = keyof typeof FAO_MEASURES;

const get = async <T>(url: string): Promise<T> => {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": openData.userAgent, Accept: "application/json" }, signal: AbortSignal.timeout(45_000) });
    if (res.ok) return res.json() as Promise<T>;
    if (attempt < 1 && (res.status === 429 || res.status >= 500)) {
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    throw new Error(`${new URL(url).host} a répondu ${res.status}`);
  }
};

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
const STOP = new Set("of the and in to by for per with a an as on at from total number rate".split(" "));
const words = (s: string) => (fold(s).match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 1 && !STOP.has(w));

/** Part des mots du thème présents dans le nom de l'indicateur, en préférant les noms courts (moins spécialisés). */
function score(theme: string, name: string) {
  const t = words(theme);
  if (!t.length) return 0;
  const n = new Set(words(name));
  const hits = t.filter((w) => n.has(w) || [...n].some((x) => x.length > 4 && (x.startsWith(w) || w.startsWith(x)))).length;
  return hits / t.length - Math.min(n.size, 30) / 300;
}

let wbCatalog: Promise<Indicator[]> | null = null;
/** Catalogue des indicateurs du développement dans le monde (environ 1 500), chargé une fois par processus. */
function worldBankCatalog() {
  wbCatalog ??= get<[unknown, { id: string; name: string; unit?: string }[]]>("https://api.worldbank.org/v2/source/2/indicators?format=json&per_page=3000")
    .then(([, list]) => (list ?? []).map((i) => ({ code: i.id, name: i.name, unit: i.unit || undefined, source: "wb" as const })))
    .catch((e) => {
      wbCatalog = null;
      throw e;
    });
  return wbCatalog;
}

async function whoSearch(theme: string): Promise<Indicator[]> {
  // Le mot le plus long du thème filtre le catalogue de l'OMS ; le classement se fait ensuite sur tout le thème
  const key = [...words(theme)].sort((a, b) => b.length - a.length)[0];
  if (!key) return [];
  const data = await get<{ value: { IndicatorCode: string; IndicatorName: string }[] }>(
    `https://ghoapi.azureedge.net/api/Indicator?$filter=${encodeURIComponent(`contains(IndicatorName,'${key.replace(/'/g, "")}')`)}`,
  );
  return data.value.map((i) => ({ code: i.IndicatorCode, name: i.IndicatorName.replace(/\s+/g, " ").trim(), source: "who" as const }));
}

/** Indicateurs retenus : codes Banque mondiale valides, puis le meilleur indicateur de chaque thème. */
async function chooseIndicators(q: StatQuery, onLog?: (m: string) => unknown): Promise<Indicator[]> {
  const chosen: Indicator[] = [];
  const add = (i?: Indicator) => i && !chosen.some((c) => c.code === i.code) && chosen.push(i);
  let wb: Indicator[] = [];
  try {
    wb = await worldBankCatalog();
  } catch (e) {
    await onLog?.(`Catalogue de la Banque mondiale indisponible : ${(e as Error).message}`);
  }
  for (const code of q.codes) add(wb.find((i) => i.code.toUpperCase() === code.trim().toUpperCase()));
  for (const theme of q.themes.slice(0, 4)) {
    let who: Indicator[] = [];
    try {
      who = await whoSearch(theme);
    } catch {
      /* l'OMS n'est qu'un complément */
    }
    const best = [...wb, ...who].map((i) => ({ i, s: score(theme, i.name) })).sort((a, b) => b.s - a.s)[0];
    // Au moins la moitié des mots du thème doivent se retrouver dans le nom : sinon, pas d'indicateur pertinent
    if (best && best.s >= 0.5) add(best.i);
  }
  return chosen.slice(0, 5);
}

const iso3Cache = new Map<string, string>();
async function iso3(code: string) {
  if (!iso3Cache.has(code)) {
    const [, list] = await get<[unknown, { id: string }[]]>(`https://api.worldbank.org/v2/country/${code}?format=json`);
    iso3Cache.set(code, list?.[0]?.id ?? code);
  }
  return iso3Cache.get(code)!;
}

async function worldBankValues(ind: Indicator, q: StatQuery): Promise<StatValue[]> {
  const date = q.from || q.to ? `&date=${q.from ?? 1960}:${q.to ?? new Date().getFullYear()}` : "";
  const url = `https://api.worldbank.org/v2/fr/country/${q.countries.join(";")}/indicator/${ind.code}?format=json&per_page=2000${date}`;
  const [, rows] = await get<[unknown, { indicator: { value: string }; country: { value: string }; date: string; value: number | null; unit?: string }[] | null]>(url);
  return (rows ?? [])
    .filter((r) => r.value !== null)
    .map((r) => ({
      fields: { indicateur: r.indicator.value, valeur: r.value!, annee: Number(r.date), pays: r.country.value, unite: r.unit || ind.unit, code: ind.code, source: WORLD_BANK_ATTRIBUTION },
      url: `https://donnees.banquemondiale.org/indicator/${ind.code}?locations=${q.countries.join("-")}`,
      source: WORLD_BANK_ATTRIBUTION,
    }));
}

async function whoValues(ind: Indicator, q: StatQuery): Promise<StatValue[]> {
  const codes = await Promise.all(q.countries.map(iso3));
  const filter = [`(${codes.map((c) => `SpatialDim eq '${c}'`).join(" or ")})`];
  if (q.from) filter.push(`TimeDim ge ${q.from}`);
  if (q.to) filter.push(`TimeDim le ${q.to}`);
  const data = await get<{ value: { SpatialDim: string; TimeDim: number; NumericValue: number | null; Dim1?: string | null; Dim2?: string | null; Dim3?: string | null }[] }>(
    `https://ghoapi.azureedge.net/api/${ind.code}?$filter=${encodeURIComponent(filter.join(" and "))}`,
  );
  const names = new Map(q.countries.map((c, i) => [codes[i], c]));
  // Les valeurs ventilées (par sexe, âge…) sont écartées au profit du total
  return data.value
    .filter((r) => r.NumericValue !== null && (!r.Dim1 || /BTSX|TOTAL/i.test(r.Dim1)) && !r.Dim2 && !r.Dim3)
    .map((r) => ({
      fields: { indicateur: ind.name, valeur: r.NumericValue!, annee: r.TimeDim, pays: names.get(r.SpatialDim) ?? r.SpatialDim, code: ind.code, source: WHO_ATTRIBUTION },
      url: `https://www.who.int/data/gho/data/indicators/indicator-details/GHO/${ind.code}`,
      source: WHO_ATTRIBUTION,
    }));
}

/* ------------------------------ FAOSTAT ------------------------------ */

const FAO = "https://faostatservices.fao.org/api/v1";
let faoToken: { value: string; until: number } | null = null;

export const faoAvailable = () => !!(process.env.FAOSTAT_USER && process.env.FAOSTAT_PASSWORD);

/** Jeton d'accès FAOSTAT (valable une heure), obtenu avec le compte et gardé jusqu'à une minute de son expiration. */
async function faoAuth(): Promise<string> {
  if (faoToken && faoToken.until > Date.now()) return faoToken.value;
  const res = await fetch(`${FAO}/auth/login`, {
    method: "POST",
    headers: { "User-Agent": openData.userAgent, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: process.env.FAOSTAT_USER ?? "", password: process.env.FAOSTAT_PASSWORD ?? "" }),
    signal: AbortSignal.timeout(30_000),
  });
  // Le message d'erreur ne reprend jamais l'identifiant ni le mot de passe
  if (!res.ok) throw new Error(`connexion à FAOSTAT refusée (${res.status})`);
  const data = (await res.json()) as { AuthenticationResult?: { AccessToken?: string; ExpiresIn?: number } };
  const value = data.AuthenticationResult?.AccessToken;
  if (!value) throw new Error("FAOSTAT n'a pas renvoyé de jeton");
  faoToken = { value, until: Date.now() + ((data.AuthenticationResult?.ExpiresIn ?? 3600) - 60) * 1000 };
  return value;
}

async function faoGet<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${FAO}/${path}`, {
      headers: { "User-Agent": openData.userAgent, Accept: "application/json", Authorization: `Bearer ${await faoAuth()}` },
      signal: AbortSignal.timeout(60_000),
    });
    if (res.ok) return res.json() as Promise<T>;
    // Jeton expiré ou refusé : une nouvelle connexion, une fois
    if (res.status === 401 && attempt === 0) {
      faoToken = null;
      continue;
    }
    if (attempt === 0 && (res.status === 429 || res.status >= 500)) {
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    throw new Error(`FAOSTAT a répondu ${res.status}`);
  }
}

let faoItems: Promise<{ code: string; label: string }[]> | null = null;
let faoAreas: Promise<Map<string, string>> | null = null;
/** Produits du domaine QCL (cultures et produits animaux), chargés une fois par processus. */
const faoItemList = () =>
  (faoItems ??= faoGet<{ data: { code: string; label: string }[] }>("en/codes/items/QCL")
    .then((d) => d.data)
    .catch((e) => {
      faoItems = null;
      throw e;
    }));
/** Code ISO à deux lettres → code de pays FAO (Congo = 46). */
const faoAreaMap = () =>
  (faoAreas ??= faoGet<{ data: { "Country Code": string; "ISO2 Code": string }[] }>("en/definitions/domain/QCL/area")
    .then((d) => new Map(d.data.filter((a) => a["ISO2 Code"]).map((a) => [a["ISO2 Code"].toUpperCase(), a["Country Code"]])))
    .catch((e) => {
      faoAreas = null;
      throw e;
    }));

/** Le produit le plus proche ; à égalité, la forme de base (« Cassava, fresh » plutôt que « Cassava leaves »). */
function bestItem(product: string, items: { code: string; label: string }[]) {
  const ranked = items
    .map((i) => ({ i, s: score(product, i.label) + (/, (fresh|raw|dry)$|^[a-z]+s?$/i.test(i.label) ? 0.05 : 0) - (/oil|leaves|offal|fat|hides|flour/i.test(i.label) && !/oil|leaves|offal|fat|hides|flour/i.test(product) ? 0.3 : 0) }))
    .sort((a, b) => b.s - a.s);
  return ranked[0] && ranked[0].s >= 0.5 ? ranked[0].i : null;
}

type FaoRow = { Zone: string; "Élément": string; Produit: string; "Année": string; "Unité": string; Valeur: string; "Code Produit": string };

async function faoValues(q: StatQuery, onLog?: (m: string) => unknown): Promise<StatValue[]> {
  const [items, areas] = await Promise.all([faoItemList(), faoAreaMap()]);
  const chosen = [...new Map((q.products ?? []).slice(0, 4).map((p) => bestItem(p, items)).filter((i) => i !== null).map((i) => [i.code, i])).values()];
  const areaCodes = q.countries.map((c) => areas.get(c)).filter(Boolean);
  if (!chosen.length || !areaCodes.length) return [];
  const elements = [...new Set((q.measures?.length ? q.measures : (["production"] as FaoMeasure[])).map((m) => FAO_MEASURES[m]).filter(Boolean))];
  await onLog?.(`FAOSTAT : ${chosen.map((i) => i.label).join(", ")}…`);
  const last = new Date().getFullYear();
  const years = Array.from({ length: last - (q.from ?? last - 30) + 1 }, (_, k) => (q.from ?? last - 30) + k).filter((y) => !q.to || y <= q.to);
  const params = new URLSearchParams({ area: areaCodes.join(","), item: chosen.map((i) => i.code).join(","), element: elements.join(","), year: years.join(",") });
  const data = await faoGet<{ data: FaoRow[] }>(`fr/data/QCL?${params}`);
  return data.data
    .filter((r) => r.Valeur !== "" && Number.isFinite(Number(r.Valeur)))
    .map((r) => ({
      fields: {
        indicateur: `${r["Élément"]} — ${r.Produit}`,
        valeur: Number(r.Valeur),
        annee: Number(r["Année"]),
        pays: r.Zone,
        unite: r["Unité"],
        code: `QCL ${r["Code Produit"]}`,
        source: FAO_ATTRIBUTION,
      },
      url: "https://www.fao.org/faostat/fr/#data/QCL",
      source: FAO_ATTRIBUTION,
    }));
}

/** Valeurs des indicateurs les plus proches de la demande, des plus récentes aux plus anciennes. */
export async function searchStats(q: StatQuery, onLog?: (m: string) => unknown): Promise<{ values: StatValue[]; indicators: string[] }> {
  const countries = q.countries.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c));
  if (!countries.length) return { values: [], indicators: [] };
  const query = { ...q, countries };
  const values: StatValue[] = [];
  const names: string[] = [];
  // Produits agricoles : FAOSTAT d'abord, la source de référence (si le compte est configuré)
  if (q.products?.length && faoAvailable()) {
    try {
      const fao = await faoValues(query, onLog);
      fao.sort((a, b) => Number(b.fields.annee) - Number(a.fields.annee));
      values.push(...(q.latestOnly ? fao.filter((x, i) => fao.findIndex((y) => y.fields.pays === x.fields.pays && y.fields.indicateur === x.fields.indicateur) === i) : fao));
      names.push(...new Set(fao.map((v) => String(v.fields.indicateur))));
    } catch (e) {
      await onLog?.(`FAOSTAT ignoré : ${(e as Error).message}`);
    }
  } else if (q.products?.length) await onLog?.("FAOSTAT non configuré (FAOSTAT_USER, FAOSTAT_PASSWORD) : production agricole indisponible.");
  const indicators = q.themes.length || q.codes.length ? await chooseIndicators(query, onLog) : [];
  if (!indicators.length) return { values: values.slice(0, q.max), indicators: names };
  await onLog?.(`Statistiques : ${indicators.map((i) => `${i.name} (${i.source === "wb" ? "Banque mondiale" : "OMS"})`).join(" ; ")}…`);
  for (const ind of indicators) {
    try {
      let v = await (ind.source === "wb" ? worldBankValues(ind, query) : whoValues(ind, query));
      v.sort((a, b) => Number(b.fields.annee) - Number(a.fields.annee));
      if (q.latestOnly) v = v.filter((x, i) => v.findIndex((y) => y.fields.pays === x.fields.pays) === i);
      values.push(...v);
    } catch (e) {
      await onLog?.(`${ind.name} ignoré : ${(e as Error).message}`);
    }
  }
  return { values: values.slice(0, q.max), indicators: [...names, ...indicators.map((i) => i.name)] };
}
