import type { PlaceField } from "./connectors/places";

/* Champs de la base Luka, utilisables côté navigateur (formulaire de contribution) comme côté serveur. */

/** Champs gardés dans la base. Les notes et avis Google, les abonnés et les photos changent vite ou ne nous appartiennent pas. */
export const KB_FIELDS = [
  "nom",
  "categorie",
  "type",
  "description",
  "adresse",
  "rue",
  "quartier",
  "arrondissement",
  "ville",
  "telephone",
  "autre_contact",
  "whatsapp",
  "site_web",
  "email",
  "facebook",
  "instagram",
  "tiktok",
  "linkedin",
  "x",
  "youtube",
  "horaires",
  "statut",
  "latitude",
  "longitude",
] as const satisfies readonly PlaceField[];
export type KbField = (typeof KB_FIELDS)[number];
export const isKbField = (f: unknown): f is KbField => (KB_FIELDS as readonly string[]).includes(f as string);

/** Lignes acceptées par fichier de contribution. */
export const MAX_CONTRIBUTION_ROWS = 5000;

export const KB_LABELS: Record<KbField, string> = {
  nom: "Nom",
  categorie: "Catégorie",
  type: "Type / spécialité",
  description: "Description",
  adresse: "Adresse",
  rue: "Rue",
  quartier: "Quartier",
  arrondissement: "Arrondissement",
  ville: "Ville",
  telephone: "Téléphone",
  autre_contact: "Autre contact",
  whatsapp: "WhatsApp",
  site_web: "Site web",
  email: "E-mail",
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
  x: "X (Twitter)",
  youtube: "YouTube",
  horaires: "Horaires",
  statut: "Statut",
  latitude: "Latitude",
  longitude: "Longitude",
};

export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

export const norm = (v: unknown) =>
  fold(String(v ?? ""))
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Colonnes qui décrivent une personne : jamais versées dans la base. */
export const PERSONAL =
  /\b(prenoms?|directeur|directrice|gerante?|responsable|proprietaire|promoteur|personne|contact perso|telephone perso|email perso|ajoute par|saisi par|auteur|enqueteur|age|naissance|cni|passeport|salaire|sexe|genre|domicile)\b/;

/** Colonne sensible : elle parle d'une personne (nom, numéro ou e-mail personnel, auteur de la saisie…). */
export const isPersonal = (label: string) => PERSONAL.test(` ${norm(label)} `);

/** Devine le champ de la base d'après le libellé d'une colonne (fichier importé, colonne sans champ de lieu). */
export function guessField(label: string): KbField | null {
  const t = ` ${norm(label)} `;
  if (PERSONAL.test(t)) return null;
  const rules: [RegExp, KbField][] = [
    [/\b(nom|name|raison sociale|denomination|etablissement|entreprise|societe|structure|enseigne)\b/, "nom"],
    [/\bwhatsapp\b/, "whatsapp"],
    [/\b(e ?mail|courriel|mail)\b/, "email"],
    [/\b(tel|telephone|phone|mobile|portable|contact)\b/, "telephone"],
    [/\b(site|web|url|internet)\b/, "site_web"],
    [/\bfacebook|\bfb\b/, "facebook"],
    [/\binstagram|\binsta\b/, "instagram"],
    [/\btiktok\b/, "tiktok"],
    [/\blinkedin\b/, "linkedin"],
    [/\byoutube\b/, "youtube"],
    [/\b(twitter|x)\b/, "x"],
    [/\bquartier\b/, "quartier"],
    [/\barrondissement\b/, "arrondissement"],
    [/\b(ville|city|commune|localite)\b/, "ville"],
    [/\brue\b/, "rue"],
    [/\b(adresse|address|localisation)\b/, "adresse"],
    [/\b(categorie|category|secteur|activite|type d etablissement)\b/, "categorie"],
    [/\b(specialite|type)\b/, "type"],
    [/\bhoraires?|heures? d ouverture\b/, "horaires"],
    [/\b(description|presentation|services?)\b/, "description"],
    [/\b(statut|etat)\b/, "statut"],
    [/\b(latitude|lat)\b/, "latitude"],
    [/\b(longitude|lon|lng)\b/, "longitude"],
  ];
  return rules.find(([re]) => re.test(t))?.[1] ?? null;
}

/** La ville d'une zone « Brazzaville, République du Congo » → « Brazzaville ». */
export const cityOfZone = (zone: string | null | undefined) => zone?.split(",")[0].trim() || null;

export const kbKey = (name: string, city: string) => `${norm(name)}|${norm(city)}`;


/** Colonne gardée telle quelle, sous son propre nom (information sans champ dédié dans la base). */
export const EXTRA_PREFIX = "autre:";
export const extraKey = (header: string) =>
  EXTRA_PREFIX +
  (norm(header)
    .replace(/ /g, "_")
    .slice(0, 40) || "colonne");
export const isExtraKey = (k: unknown): k is string => typeof k === "string" && /^autre:[a-z0-9_]{1,40}$/.test(k);

/** Ce que devient une colonne d'un fichier : un champ de la base, une information gardée telle quelle, ou retirée (null). */
export type ColumnTarget = KbField | string | null;

/** Libellé d'une information de la base (champ connu ou colonne gardée telle quelle). */
export const fieldLabel = (k: string) =>
  isExtraKey(k) ? k.slice(EXTRA_PREFIX.length).replace(/_/g, " ") : (KB_LABELS[k as KbField] ?? OTHER_LABELS[k] ?? k);

/** Libellés des champs propres aux organisations, personnes et publications. */
const OTHER_LABELS: Record<string, string> = {
  date: "Date",
  annee: "Année",
  revue: "Revue",
  doi: "DOI",
  discipline: "Discipline",
  resume: "Résumé",
  langue: "Langue",
  type_document: "Type de document",
  lien: "Lien",
  openalex: "OpenAlex",
  sigle: "Sigle",
  pays: "Pays",
  ror: "ROR",
  orcid: "ORCID",
  affiliation: "Affiliation",
  page_profil: "Page de profil",
  wikidata: "Wikidata",
  fonction: "Fonction",
};

/**
 * Proposition par défaut : les colonnes sensibles sont retirées, les colonnes reconnues vont dans leur champ
 * (une seule colonne par champ), toutes les autres sont gardées telles quelles.
 */
export function defaultTargets(headers: string[]): ColumnTarget[] {
  const used = new Set<string>();
  return headers.map((h) => {
    if (isPersonal(h)) return null;
    const f = guessField(h);
    const target = f && !used.has(f) ? f : extraKey(h);
    if (used.has(target)) return null;
    used.add(target);
    return target;
  });
}

/* ------------------------------------------------------------------ */
/* Types de fiches                                                     */
/* ------------------------------------------------------------------ */

export const ENTITY_TYPES = ["lieu", "organisation", "personne", "publication"] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];
export const isEntityType = (t: unknown): t is EntityType => (ENTITY_TYPES as readonly string[]).includes(t as string);

export const ENTITY_LABELS: Record<EntityType, { one: string; many: string }> = {
  lieu: { one: "Lieu", many: "Lieux" },
  organisation: { one: "Organisation", many: "Organisations" },
  personne: { one: "Personne", many: "Personnes" },
  publication: { one: "Publication", many: "Publications" },
};

/** Liens possibles entre fiches. */
export const RELATIONS = ["auteur_de", "membre_de", "situe_a"] as const;
export type Relation = (typeof RELATIONS)[number];

/** Champs gardés pour les types autres que les lieux (ceux-ci reprennent KB_FIELDS). */
const PUBLICATION_FIELDS = ["date", "annee", "revue", "doi", "discipline", "resume", "langue", "type_document", "lien", "openalex"] as const;
const ORGANISATION_FIELDS = ["sigle", "pays", "type", "description", "adresse", "ville", "telephone", "site_web", "email", "openalex", "ror", "wikidata"] as const;
/**
 * Une personne n'est gardée que sous son identité professionnelle publique (telle qu'elle signe ses travaux).
 * Jamais de téléphone, d'e-mail, d'adresse ni de photo : ces champs ne figurent pas dans la liste.
 */
const PERSONNE_FIELDS = ["orcid", "discipline", "affiliation", "fonction", "page_profil", "openalex", "wikidata"] as const;

export const ENTITY_FIELDS: Record<EntityType, readonly string[]> = {
  lieu: KB_FIELDS,
  organisation: ORGANISATION_FIELDS,
  personne: PERSONNE_FIELDS,
  publication: PUBLICATION_FIELDS,
};

/** Un champ accepté pour ce type de fiche (les colonnes gardées telles quelles ne valent que pour les lieux). */
export const acceptsField = (type: EntityType, f: string) => ENTITY_FIELDS[type].includes(f) || (type === "lieu" && isExtraKey(f));

const idOf = (v: unknown) =>
  String(v ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?(doi\.org|orcid\.org|openalex\.org|ror\.org|www\.wikidata\.org\/wiki)\//, "");

/**
 * Clé unique d'une fiche dans son type. Un lieu garde la clé historique nom|ville ; les autres types
 * préfèrent un identifiant public (DOI, ORCID, OpenAlex, ROR, Wikidata) et se rabattent sur le nom.
 */
export function entityKey(type: EntityType, name: string, opts: { city?: string | null; fields?: Record<string, unknown> } = {}): string {
  const f = opts.fields ?? {};
  const by = (...ids: string[]) => ids.map((k) => (idOf(f[k]) ? `${k}:${idOf(f[k])}` : "")).find(Boolean);
  switch (type) {
    case "lieu":
      return kbKey(name, opts.city ?? "");
    case "publication":
      return by("doi", "openalex") ?? `titre:${norm(name)}|${norm(f.annee ?? String(f.date ?? "").slice(0, 4))}`;
    case "personne":
      return by("orcid", "openalex", "wikidata") ?? `nom:${norm(name)}|${norm(f.affiliation)}`;
    case "organisation":
      return by("ror", "openalex", "wikidata") ?? `nom:${norm(name)}|${norm(opts.city ?? f.pays)}`;
  }
}
