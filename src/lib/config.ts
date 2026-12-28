// Configuration centrale : limites et fournisseurs (lue depuis l'environnement)

const num = (v: string | undefined, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};

export type RefreshFrequency = "hebdo" | "mensuelle";

export const limits = {
  free: {
    collectesPerDay: num(process.env.FREE_COLLECTES_PER_DAY, 5),
    maxRows: num(process.env.FREE_MAX_ROWS, 200),
    maxQueries: num(process.env.FREE_MAX_QUERIES, 3),
    pagesPerQuery: 4,
    charsPerPage: 6000,
    /** Sites web d'établissements lus pour compléter contacts et réseaux sociaux. */
    maxEnrichSites: num(process.env.FREE_MAX_ENRICH_SITES, 25),
    /** Lieux dont l'arrondissement et le quartier sont retrouvés par leurs coordonnées (1 par seconde). */
    maxReverseGeocode: num(process.env.FREE_MAX_REVERSE_GEOCODE, 200),
    /** Enrichissement d'un fichier : lignes complétées au maximum (une recherche web par ligne). */
    maxEnrichRows: num(process.env.FREE_MAX_ENRICH_ROWS, 20),
    /** Lieux sans contact cherchés sur le web à leur nom, par collecte (une recherche et un appel IA chacun). */
    maxContactSearches: num(process.env.FREE_MAX_CONTACT_SEARCHES, 20),
  },
  /** Premium : sources payantes (Google Maps et réseaux sociaux via Apify), volumes plus élevés. */
  premium: {
    collectesPerDay: num(process.env.PREMIUM_COLLECTES_PER_DAY, 30),
    maxRows: num(process.env.PREMIUM_MAX_ROWS, 10_000),
    maxQueries: num(process.env.PREMIUM_MAX_QUERIES, 12),
    pagesPerQuery: 5,
    charsPerPage: 8000,
    maxEnrichSites: num(process.env.PREMIUM_MAX_ENRICH_SITES, 200),
    maxReverseGeocode: num(process.env.PREMIUM_MAX_REVERSE_GEOCODE, 1000),
    maxEnrichRows: num(process.env.PREMIUM_MAX_ENRICH_ROWS, 300),
    maxContactSearches: num(process.env.PREMIUM_MAX_CONTACT_SEARCHES, 20),
  },
  globalLlmCallsPerDay: num(process.env.GLOBAL_LLM_CALLS_PER_DAY, 500),
  maxConcurrentPerUser: 1,
  /** Colonnes maximum par collecte. */
  maxColumns: 25,
  /** Mise à jour automatique : collectes suivies et fréquences permises, selon la formule. */
  refresh: {
    free: { maxFollowed: num(process.env.FREE_MAX_FOLLOWED, 1), frequencies: ["mensuelle"] as RefreshFrequency[] },
    premium: { maxFollowed: num(process.env.PREMIUM_MAX_FOLLOWED, 10), frequencies: ["hebdo", "mensuelle"] as RefreshFrequency[] },
  },
  /** Enrichissement : lignes acceptées à l'import (au-delà de la limite de la formule, le reste est ignoré). */
  maxImportRows: 2000,
  /** Collectes exécutées en même temps par le serveur ; les autres attendent dans la file. */
  workerConcurrency: num(process.env.WORKER_CONCURRENCY, 2),
  /** Plafond technique d'une collecte, toutes formules confondues. */
  hardMaxRows: 50_000,
};

export type LlmProvider = { name: string; provider: string; baseUrl: string; apiKey: string; model: string };

/**
 * Fournisseurs d'IA, essayés dans l'ordre : LLM_* d'abord, puis LLM_2_*, LLM_3_*… (jusqu'à LLM_20_*).
 * Un fournisseur supplémentaire reprend l'URL et la clé du précédent s'il ne les précise pas : ajouter
 * LLM_2_MODEL suffit pour un autre modèle du même fournisseur (chez Groq, chaque modèle a son propre quota).
 * Une nouvelle adresse (LLM_n_BASE_URL) demande sa propre clé (LLM_n_API_KEY).
 */
export const llmProviders: LlmProvider[] = (() => {
  const list: LlmProvider[] = [];
  let baseUrl = "https://api.groq.com/openai/v1";
  let apiKey = "";
  for (let i = 1; i <= 20; i++) {
    const p = i === 1 ? "LLM_" : `LLM_${i}_`;
    const model = process.env[`${p}MODEL`]?.trim() || (i === 1 ? "openai/gpt-oss-120b" : "");
    const ownUrl = process.env[`${p}BASE_URL`]?.trim();
    // Une autre adresse veut sa propre clé : celle du fournisseur précédent n'y serait pas valable
    apiKey = process.env[`${p}API_KEY`]?.trim() || (ownUrl && ownUrl !== baseUrl ? "" : apiKey);
    baseUrl = ownUrl || baseUrl;
    if (!model || !apiKey) continue;
    let provider = "inconnu";
    try {
      provider = new URL(baseUrl).host;
    } catch {
      /* URL invalide : l'appel échouera et le fournisseur suivant prendra le relais */
    }
    list.push({ name: `${provider} · ${model}`, provider, baseUrl: baseUrl.replace(/\/$/, ""), apiKey, model });
  }
  return list;
})();

/** Prix du modèle IA, en dollars par million de jetons (pour estimer le coût par client). */
export const llmPricing = {
  inputPerMTok: num(process.env.LLM_PRICE_INPUT_USD_PER_MTOK, 0.15),
  outputPerMTok: num(process.env.LLM_PRICE_OUTPUT_USD_PER_MTOK, 0.6),
};
export const llmCostUsd = (promptTokens: number, completionTokens: number) =>
  (promptTokens * llmPricing.inputPerMTok + completionTokens * llmPricing.outputPerMTok) / 1_000_000;

export const tavilyKey = process.env.TAVILY_API_KEY ?? "";

/** Sources ouvertes : OpenStreetMap (Overpass pour les lieux, Nominatim pour les villes). */
export const openData = {
  /** Plusieurs serveurs Overpass séparés par des virgules : le suivant est essayé si l'un est saturé. */
  overpassUrls: (
    process.env.OVERPASS_URL ||
    "https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter"
  )
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean),
  nominatimUrl: process.env.NOMINATIM_URL || "https://nominatim.openstreetmap.org",
  /** Les services OpenStreetMap demandent un User-Agent qui identifie l'application. */
  userAgent: process.env.CRAWLER_USER_AGENT || "Luka/1.0 (collecte de donnees ouvertes)",
};

/**
 * Remplissage de la base, la nuit, depuis OpenStreetMap : villes parcourues (séparées par des virgules ;
 * vide pour désactiver) et paires ville-catégorie traitées par passage de dix minutes.
 */
export const seed = {
  cities: (process.env.SEED_CITIES ?? "Brazzaville,Pointe-Noire")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean),
  perPass: num(process.env.SEED_PER_PASS, 2),
};

/** Jeux de données publics : demandes de la liste lancées par jour (0 pour arrêter). */
export const publicDatasetsPerDay = (() => {
  const n = Number(process.env.PUBLIC_DATASETS_PER_DAY ?? 10);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 10;
})();

/** Pays ajouté au nom d'une ville pour la trouver sur la carte (« Pointe-Noire » existe aussi en Guadeloupe). */
export const mapCountry = process.env.MAP_COUNTRY?.trim() || "Congo";
export const cityOnMap = (city: string) => (mapCountry ? `${city}, ${mapCountry}` : city);

export type Tier = "free" | "premium";
/** Limites de la formule d'une collecte ou d'un utilisateur. */
export const tierLimits = (tier: string | null | undefined) => (tier === "premium" ? limits.premium : limits.free);

/** Apify : robots Google Maps, Instagram et Facebook (Premium uniquement). */
export const apify = {
  token: process.env.APIFY_TOKEN ?? "",
  gmapsActor: process.env.APIFY_GMAPS_ACTOR || "compass~crawler-google-places",
  instagramActor: process.env.APIFY_INSTAGRAM_ACTOR || "apify~instagram-profile-scraper",
  facebookActor: process.env.APIFY_FACEBOOK_ACTOR || "apify~facebook-pages-scraper",
  /** Dépense maximale par collecte, en dollars : Apify arrête les robots au-delà. */
  maxUsdPerCollecte: num(process.env.APIFY_MAX_USD_PER_COLLECTE, 5),
};
