/** Thèmes du catalogue (filtres de la page Explorer). */
export const THEMES = {
  sante: "Santé",
  commerce: "Commerce et services",
  loisirs: "Hôtels, restaurants et loisirs",
  education: "Éducation",
  finance: "Argent et finance",
  institutions: "Administration et institutions",
  organisations: "Entreprises et organisations",
  personnes: "Personnes publiques",
  recherche: "Publications et recherche",
  statistiques: "Statistiques et chiffres",
} as const;
export type Theme = keyof typeof THEMES;
export const isTheme = (v: unknown): v is Theme => typeof v === "string" && v in THEMES;

/**
 * Jeux de données publics : demandes lancées automatiquement, 10 par jour, au nom du compte « Luka ».
 * Chaque résultat attend la relecture de l'administrateur avant d'être publié dans Explorer, en CSV.
 *
 * Le numéro d'une demande est sa place dans la liste : pour en ajouter, écris-la à la fin du dernier groupe, ou
 * dans un nouveau groupe à la fin (jamais au milieu, les numéros suivants changeraient). Une demande déjà lancée ne
 * change plus, même si son texte est modifié ici.
 */
const GROUPS: [Theme, string[]][] = [
  [
    "sante",
    [
      "Pharmacies de Brazzaville avec téléphone",
      "Pharmacies de Pointe-Noire avec horaires",
      "Hôpitaux de Brazzaville",
      "Cliniques privées de Pointe-Noire",
      "Laboratoires d'analyses médicales à Brazzaville",
      "Cabinets dentaires à Brazzaville",
      "Centres de santé intégrés de Pointe-Noire",
      "Cabinets médicaux du quartier Poto-Poto à Brazzaville",
      "Cliniques vétérinaires à Brazzaville",
      "Pharmacies de Dolisie",
    ],
  ],
  [
    "commerce",
    [
      "Supermarchés de Brazzaville",
      "Boulangeries de Pointe-Noire",
      "Quincailleries de Brazzaville",
      "Boutiques de téléphonie à Pointe-Noire",
      "Garages automobiles à Brazzaville",
      "Salons de coiffure à Pointe-Noire",
      "Instituts de beauté à Brazzaville",
      "Boutiques de vêtements à Pointe-Noire",
      "Stations-service de Brazzaville",
      "Marchés de Brazzaville",
    ],
  ],
  [
    "loisirs",
    [
      "Hôtels de Brazzaville avec site web",
      "Hôtels de Pointe-Noire avec nombre d'étoiles",
      "Restaurants de Pointe-Noire",
      "Maquis et restaurants de Bacongo à Brazzaville",
      "Bars et lounges de Brazzaville",
      "Boîtes de nuit de Pointe-Noire",
      "Cinémas au Congo-Brazzaville",
      "Salles de sport à Brazzaville",
      "Piscines à Pointe-Noire",
      "Sites touristiques du Congo-Brazzaville",
    ],
  ],
  [
    "education",
    [
      "Écoles primaires de Brazzaville",
      "Lycées de Pointe-Noire",
      "Écoles maternelles de Brazzaville",
      "Universités du Congo-Brazzaville",
      "Grandes écoles et instituts supérieurs à Brazzaville",
      "Auto-écoles de Pointe-Noire",
      "Bibliothèques de Brazzaville",
      "Centres de formation professionnelle au Congo-Brazzaville",
      "Écoles privées de Pointe-Noire avec téléphone",
      "Facultés et instituts de l'Université Marien Ngouabi",
    ],
  ],
  [
    "finance",
    [
      "Banques de Brazzaville",
      "Agences bancaires de Pointe-Noire",
      "Distributeurs automatiques de billets à Brazzaville",
      "Établissements de microfinance au Congo-Brazzaville",
      "Points de transfert d'argent à Pointe-Noire",
      "Compagnies d'assurance au Congo-Brazzaville",
      "Bureaux de change à Brazzaville",
      "Banques commerciales agréées en République du Congo",
      "Agences MTN Mobile Money à Brazzaville",
      "Agences Airtel Money à Pointe-Noire",
    ],
  ],
  [
    "institutions",
    [
      "Ministères de la République du Congo",
      "Mairies et arrondissements de Brazzaville",
      "Ambassades à Brazzaville",
      "Commissariats de police de Pointe-Noire",
      "Bureaux de poste au Congo-Brazzaville",
      "Agences et organismes publics de l'État congolais",
      "Partis politiques du Congo-Brazzaville",
      "Départements du Congo-Brazzaville et leurs chefs-lieux",
      "Tribunaux de Brazzaville",
      "Chambres de commerce du Congo-Brazzaville",
    ],
  ],
  [
    "organisations",
    [
      "Entreprises pétrolières au Congo-Brazzaville",
      "Opérateurs de téléphonie au Congo-Brazzaville",
      "ONG actives au Congo-Brazzaville",
      "Associations de Pointe-Noire",
      "Médias et journaux du Congo-Brazzaville",
      "Radios et télévisions du Congo-Brazzaville",
      "Compagnies aériennes desservant Brazzaville",
      "Agences de voyage de Pointe-Noire",
      "Cabinets d'avocats à Brazzaville",
      "Espaces de coworking et incubateurs à Brazzaville",
    ],
  ],
  [
    "personnes",
    [
      "Ministres du gouvernement actuel de la République du Congo",
      "Présidents de la République du Congo depuis l'indépendance",
      "Députés de l'Assemblée nationale du Congo-Brazzaville",
      "Maires successifs de Brazzaville",
      "Écrivains du Congo-Brazzaville",
      "Musiciens célèbres du Congo-Brazzaville",
      "Footballeurs de l'équipe nationale du Congo-Brazzaville",
      "Chercheurs congolais en agronomie (Congo-Brazzaville)",
      "Recteurs de l'Université Marien Ngouabi",
      "Ambassadeurs de la République du Congo à l'étranger",
    ],
  ],
  [
    "recherche",
    [
      "Articles scientifiques sur le paludisme au Congo-Brazzaville",
      "Publications sur la forêt du bassin du Congo",
      "Recherches sur le manioc au Congo-Brazzaville",
      "Articles sur la drépanocytose au Congo-Brazzaville",
      "Publications de l'Université Marien Ngouabi depuis 2020",
      "Études sur l'économie pétrolière du Congo-Brazzaville",
      "Articles sur la biodiversité du parc national d'Odzala-Kokoua",
      "Recherches sur l'éducation au Congo-Brazzaville",
      "Publications scientifiques sur le fleuve Congo",
      "Articles sur la santé maternelle au Congo-Brazzaville",
    ],
  ],
  [
    "statistiques",
    [
      "Production de manioc en République du Congo de 2010 à 2023",
      "Production de bananes plantains en République du Congo",
      "Importations de riz de la République du Congo par année",
      "Superficie forestière de la République du Congo par année",
      "Production de poisson en République du Congo",
      "Prix des forfaits internet MTN et Airtel au Congo-Brazzaville",
      "Population des villes du Congo-Brazzaville",
      "Nombre de poulets élevés en République du Congo par année",
      "Production de cacao et de café en République du Congo",
      "Textes de loi sur la protection des données personnelles au Congo-Brazzaville",
    ],
  ],
];

/** Les demandes dans l'ordre, avec leur thème. */
export const DEMANDES_PUBLIQUES = GROUPS.flatMap(([theme, list]) => list.map((request) => ({ theme, request })));
