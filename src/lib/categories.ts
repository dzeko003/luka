import { norm } from "./kb-fields";

/**
 * Liste fermée des catégories de lieux. Une demande, quelle que soit sa formulation (« pharmacies », « officines »,
 * « où acheter des médicaments »), est ramenée à un code ; les fiches de la base sont rangées sous le libellé de ce
 * code. La base retrouve ainsi les mêmes fiches pour toutes les reformulations d'une même demande.
 *
 * Ordre : les catégories les plus précises d'abord (« auto-école » avant « école »), car la première qui
 * correspond l'emporte quand un texte n'en désigne qu'une.
 */

type Category = {
  label: string;
  /** Étiquettes OpenStreetMap (clé=valeur) de la catégorie. */
  osm: string[];
  /** Mots et expressions qui la désignent, en français et en anglais, sans accents (le pluriel en s, x ou es est accepté). */
  words: string[];
};

export const CATEGORIES = {
  pharmacie: { label: "Pharmacie", osm: ["amenity=pharmacy", "healthcare=pharmacy"], words: ["pharmacie", "parapharmacie", "officine", "medicament", "pharmacy", "drugstore", "chemist"] },
  veterinaire: { label: "Vétérinaire", osm: ["amenity=veterinary"], words: ["veterinaire", "veterinary", "vet"] },
  hopital: { label: "Hôpital", osm: ["amenity=hospital", "healthcare=hospital"], words: ["hopital", "hopitaux", "chu", "centre hospitalier", "hospital"] },
  laboratoire: { label: "Laboratoire d'analyses", osm: ["healthcare=laboratory"], words: ["laboratoire d analyse", "laboratoire medical", "laboratoire de biologie", "medical laboratory"] },
  dentiste: { label: "Dentiste", osm: ["amenity=dentist", "healthcare=dentist"], words: ["dentiste", "cabinet dentaire", "dentist"] },
  cabinet_medical: { label: "Cabinet médical", osm: ["amenity=doctors", "healthcare=doctor"], words: ["cabinet medical", "medecin", "docteur", "generaliste", "doctor"] },
  clinique: { label: "Clinique", osm: ["amenity=clinic", "healthcare=clinic", "healthcare=centre"], words: ["clinique", "polyclinique", "centre de sante", "centre medical", "dispensaire", "clinic", "health centre"] },
  auto_ecole: { label: "Auto-école", osm: ["amenity=driving_school"], words: ["auto ecole", "driving school"] },
  ecole_maternelle: { label: "École maternelle", osm: ["amenity=kindergarten"], words: ["ecole maternelle", "maternelle", "creche", "jardin d enfant", "kindergarten"] },
  universite: { label: "Université", osm: ["amenity=university"], words: ["universite", "faculte", "grande ecole", "institut superieur", "enseignement superieur", "university"] },
  lycee: { label: "Lycée / collège", osm: ["amenity=college"], words: ["lycee", "college", "high school"] },
  ecole: { label: "École", osm: ["amenity=school"], words: ["ecole", "ecole primaire", "complexe scolaire", "groupe scolaire", "etablissement scolaire", "school"] },
  bibliotheque: { label: "Bibliothèque", osm: ["amenity=library"], words: ["bibliotheque", "mediatheque", "library"] },
  fast_food: { label: "Restauration rapide", osm: ["amenity=fast_food"], words: ["restauration rapide", "fast food", "fastfood", "snack"] },
  restaurant: { label: "Restaurant", osm: ["amenity=restaurant"], words: ["restaurant", "resto", "maquis", "gargote"] },
  cafe: { label: "Café", osm: ["amenity=cafe"], words: ["cafe", "salon de the", "coffee shop"] },
  boite_de_nuit: { label: "Boîte de nuit", osm: ["amenity=nightclub"], words: ["boite de nuit", "discotheque", "nightclub", "night club", "club de nuit"] },
  bar: { label: "Bar", osm: ["amenity=bar", "amenity=pub", "amenity=biergarten"], words: ["bar", "pub", "buvette", "lounge", "nganda"] },
  mairie: { label: "Mairie", osm: ["amenity=townhall"], words: ["mairie", "hotel de ville", "town hall", "townhall"] },
  hebergement: { label: "Maison d'hôtes / auberge", osm: ["tourism=guest_house", "tourism=hostel", "tourism=apartment"], words: ["maison d hote", "auberge", "residence hoteliere", "appartement meuble", "guest house", "hostel"] },
  hotel: { label: "Hôtel", osm: ["tourism=hotel", "tourism=motel"], words: ["hotel", "motel", "hostellerie"] },
  distributeur: { label: "Distributeur", osm: ["amenity=atm"], words: ["distributeur", "guichet automatique", "atm", "gab"] },
  microfinance: { label: "Microfinance / transfert d'argent", osm: ["amenity=money_transfer", "amenity=bureau_de_change", "office=financial"], words: ["microfinance", "mutuelle d epargne", "transfert d argent", "mobile money", "bureau de change", "money transfer"] },
  banque: { label: "Banque", osm: ["amenity=bank"], words: ["banque", "etablissement bancaire", "bank"] },
  assurance: { label: "Assurance", osm: ["office=insurance"], words: ["assurance", "assureur", "insurance"] },
  station_service: { label: "Station-service", osm: ["amenity=fuel"], words: ["station service", "station essence", "carburant", "fuel station", "petrol station", "gas station"] },
  supermarche: { label: "Supermarché", osm: ["shop=supermarket", "shop=convenience"], words: ["supermarche", "hypermarche", "superette", "alimentation generale", "epicerie", "supermarket", "grocery"] },
  marche: { label: "Marché", osm: ["amenity=marketplace"], words: ["marche", "marketplace", "market"] },
  boulangerie: { label: "Boulangerie", osm: ["shop=bakery", "shop=pastry"], words: ["boulangerie", "patisserie", "bakery"] },
  coiffeur: { label: "Coiffeur", osm: ["shop=hairdresser"], words: ["coiffeur", "coiffeuse", "coiffure", "barbier", "hairdresser", "barber"] },
  beaute: { label: "Institut de beauté", osm: ["shop=beauty", "leisure=spa"], words: ["institut de beaute", "esthetique", "onglerie", "spa", "beauty salon"] },
  vetements: { label: "Vêtements", osm: ["shop=clothes", "craft=tailor"], words: ["vetement", "pret a porter", "boutique de mode", "tailleur", "couture", "clothes"] },
  telephonie: { label: "Téléphonie", osm: ["shop=mobile_phone"], words: ["telephonie", "telephone portable", "mobile phone", "phone shop"] },
  quincaillerie: { label: "Quincaillerie", osm: ["shop=hardware", "shop=doityourself"], words: ["quincaillerie", "materiaux de construction", "hardware store"] },
  garage: { label: "Garage", osm: ["shop=car_repair"], words: ["garage", "garagiste", "mecanique auto", "car repair"] },
  agence_voyage: { label: "Agence de voyage", osm: ["shop=travel_agency"], words: ["agence de voyage", "billetterie", "travel agency"] },
  gare: { label: "Gare / transport", osm: ["amenity=bus_station", "railway=station"], words: ["gare", "gare routiere", "agence de transport", "bus station", "train station"] },
  lieu_de_culte: { label: "Lieu de culte", osm: ["amenity=place_of_worship"], words: ["lieu de culte", "eglise", "paroisse", "cathedrale", "mosquee", "temple", "church", "mosque"] },
  police: { label: "Police", osm: ["amenity=police"], words: ["police", "commissariat", "gendarmerie"] },
  poste: { label: "Bureau de poste", osm: ["amenity=post_office"], words: ["bureau de poste", "post office"] },
  administration: { label: "Administration", osm: ["office=government"], words: ["ministere", "administration", "prefecture", "direction generale", "service public", "government office"] },
  ambassade: { label: "Ambassade", osm: ["amenity=embassy", "office=diplomatic"], words: ["ambassade", "consulat", "embassy", "consulate"] },
  ong: { label: "ONG / association", osm: ["office=ngo", "office=association"], words: ["ong", "ngo", "association", "organisation non gouvernementale"] },
  avocat: { label: "Avocat / notaire", osm: ["office=lawyer", "office=notary"], words: ["avocat", "notaire", "huissier", "cabinet d avocat", "lawyer", "notary"] },
  coworking: { label: "Espace de coworking", osm: ["amenity=coworking_space"], words: ["coworking", "incubateur"] },
  entreprise: { label: "Entreprise", osm: ["office=company"], words: ["entreprise", "societe", "siege social", "company"] },
  cinema: { label: "Cinéma", osm: ["amenity=cinema"], words: ["cinema", "movie theater"] },
  culture: { label: "Centre culturel / théâtre", osm: ["amenity=theatre", "amenity=arts_centre"], words: ["centre culturel", "theatre", "salle de spectacle", "arts centre"] },
  musee: { label: "Musée", osm: ["tourism=museum", "tourism=gallery"], words: ["musee", "galerie d art", "museum"] },
  salle_de_sport: { label: "Salle de sport", osm: ["leisure=fitness_centre"], words: ["salle de sport", "musculation", "fitness", "gym"] },
  piscine: { label: "Piscine", osm: ["leisure=swimming_pool"], words: ["piscine", "swimming pool"] },
  sport: { label: "Stade / centre sportif", osm: ["leisure=stadium", "leisure=sports_centre"], words: ["stade", "centre sportif", "complexe sportif", "terrain de football", "gymnase", "stadium", "sports centre"] },
  parc: { label: "Parc / jardin", osm: ["leisure=park"], words: ["parc", "jardin public", "square", "park"] },
  tourisme: { label: "Site touristique", osm: ["tourism=attraction", "tourism=viewpoint", "historic=monument"], words: ["site touristique", "attraction", "monument", "tourist attraction"] },
} satisfies Record<string, Category>;

export type CategoryCode = keyof typeof CATEGORIES;
export const CATEGORY_CODES = Object.keys(CATEGORIES) as CategoryCode[];
export const isCategory = (v: unknown): v is CategoryCode => typeof v === "string" && v in CATEGORIES;

/** Expression régulière (syntaxe commune à JavaScript et PostgreSQL) qui reconnaît ces mots entiers, au singulier ou au pluriel. */
export function wordsRegex(words: string[], js = false) {
  const alts = [...new Set(words.map((w) => norm(w)).filter(Boolean))].map((w) => w.split(" ").join("[^a-z0-9]+"));
  if (!alts.length) return null;
  const [start, end] = js ? ["(?:^|[^a-z0-9])", "(?![a-z0-9])"] : ["\\m", "\\M"];
  return `${start}(${alts.join("|")})(s|x|es)?${end}`;
}

const tests = CATEGORY_CODES.map((code) => [code, new RegExp(wordsRegex([CATEGORIES[code].label, ...CATEGORIES[code].words], true)!)] as const);

/** Toutes les catégories désignées dans un texte (« restaurants et bars » → restaurant, bar). */
export function categoriesIn(text: unknown): CategoryCode[] {
  const t = norm(text);
  if (!t) return [];
  return tests.filter(([, re]) => re.test(t)).map(([code]) => code);
}

/** La catégorie d'un texte court (« Pharmacy », « Boîte de nuit », « clinique vétérinaire »), ou null. */
export const categoryOf = (text: unknown): CategoryCode | null => categoriesIn(text)[0] ?? null;

/** La catégorie d'une étiquette OpenStreetMap (amenity=pharmacy → pharmacie). */
export function categoryOfOsm(key: string, value: string): CategoryCode | null {
  const tag = `${key}=${value}`;
  return CATEGORY_CODES.find((code) => (CATEGORIES[code].osm as string[]).includes(tag)) ?? null;
}

/** Libellé commun d'une catégorie reconnue ; sinon le texte reçu, tel quel. */
export function categoryLabel(text: string | null | undefined): string | null {
  if (!text?.trim()) return null;
  const code = categoryOf(text);
  return code ? CATEGORIES[code].label : text.trim();
}

/** Mots qui désignent ces catégories, pour les chercher dans les fiches (libellé et synonymes). */
export const categoryWords = (codes: CategoryCode[]) => codes.flatMap((code) => [CATEGORIES[code].label, ...CATEGORIES[code].words]);

/** Filtres OpenStreetMap de ces catégories. */
export function categoryFilters(codes: CategoryCode[]): { key: string; values: string[] }[] {
  const byKey = new Map<string, Set<string>>();
  for (const tag of codes.flatMap((code) => CATEGORIES[code].osm as string[])) {
    const [key, value] = tag.split("=");
    if (!byKey.has(key)) byKey.set(key, new Set());
    byKey.get(key)!.add(value);
  }
  return [...byKey].map(([key, values]) => ({ key, values: [...values] }));
}
