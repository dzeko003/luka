# Luka

> *luka* : « chercher », en lingala.

Luka est une plateforme de collecte de données. Tu décris en français ce que tu cherches
(« les arrondissements de Brazzaville avec leur maire », « les villes du Cameroun »…),
Luka propose les colonnes du tableau, cherche dans les sources ouvertes et sur le web, extrait les données
et te les présente **avec la source de chaque ligne**. Tu vérifies, puis tu exportes.

## Fonctionnalités

**Collectes**
- Demande décrite en français, avec des colonnes suggérées et modifiables
- Sources structurées d'abord, recherche web ensuite pour compléter :
  - **lieux** : base commune, OpenStreetMap, Wikidata ; Google Maps en Premium ;
  - **publications** : OpenAlex ;
  - **statistiques** : FAOSTAT, Banque mondiale, OMS ;
  - **organisations et personnalités** : Wikidata ;
  - **reste** : recherche web (Tavily), puis lecture des pages et extraction selon le tableau, sans rien inventer.
- Contacts complétés depuis les sites des établissements (e-mail, téléphone, réseaux sociaux) ; pages Facebook et Instagram en Premium
- Fusion des doublons, conversion des nombres, source et niveau de confiance pour chaque ligne
- Vérification ligne par ligne (valider, rejeter, corriger une case), export CSV (compatible Excel en français) et JSON
- Enrichissement d'un fichier Excel ou CSV importé, collectes actualisées à intervalle régulier, annulation d'une collecte lancée
- File d'attente : les collectes tournent dans un travailleur séparé et reprennent si le serveur redémarre

**Base commune**
- Les lignes validées des collectes partagées alimentent une base publique de lieux, organisations, personnes et publications
- Chaque valeur garde sa source, sa date et le nombre d'origines distinctes qui l'ont confirmée
- Revérification de nuit à la source (OpenStreetMap, Wikidata, OpenAlex) ; la confiance baisse avec l'âge d'une fiche
- Explorateur et fiches publiques (`/explorer`, `/fiches/…`), corrections et demandes de retrait proposées par les visiteurs
  connectés, contributions de fichiers, modération dans la console

**Comptes et garde-fous**
- E-mail et mot de passe avec activation par lien, Google (facultatif), captcha Cloudflare Turnstile (facultatif)
- Formule gratuite (partage dans la base commune obligatoire) et Premium (collectes privées possibles, plus de lignes)
- Quotas par utilisateur, plafond global d'appels au modèle par jour, fournisseurs de secours quand un modèle est saturé,
  journal de chaque appel (`llm_usage`)
- Console d'administration protégée par un second facteur (Google Authenticator)

## Démarrer en local

Prérequis : Node.js 22 ou plus récent, et Docker.

```bash
npm install
cp .env.example .env.local      # puis remplir les clés (voir ci-dessous)
npm run db:up                   # PostgreSQL local (port 5544)
node scripts/migrate.mjs        # crée les tables
npm run dev                     # http://localhost:3000
```

### Clés

Seule la clé du modèle est indispensable. Sans les autres, la source ou la fonction correspondante est simplement
désactivée. Le détail de chaque variable est dans `.env.example`.

| Variable | Rôle | Où l'obtenir |
|---|---|---|
| `LLM_API_KEY` (+ `LLM_BASE_URL`, `LLM_MODEL`) | Modèle de langage, indispensable | https://console.groq.com (ou toute API compatible OpenAI) |
| `TAVILY_API_KEY` | Recherche web | https://tavily.com |
| `OPENALEX_API_KEY` | Publications scientifiques | https://openalex.org/settings/api |
| `FAOSTAT_USER` / `FAOSTAT_PASSWORD` | Production agricole et animale | Compte FAOSTAT gratuit |
| `APIFY_TOKEN` | Google Maps, Facebook, Instagram (Premium) | https://apify.com |
| `GOOGLE_CLIENT_ID` / `SECRET` | Connexion avec Google | Google Cloud Console → Identifiants OAuth |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | Captcha | Cloudflare → Turnstile |
| `SMTP_*`, `MAIL_FROM` | E-mails (activation, fin de collecte) | Ton fournisseur d'e-mail |
| `SENTRY_DSN` | Suivi des erreurs | https://sentry.io |

Pour changer de modèle, il suffit de modifier `LLM_BASE_URL`, `LLM_MODEL` et `LLM_API_KEY` : toute API compatible
OpenAI fonctionne (Groq, OpenRouter, Cerebras, Mistral, Ollama…). Des fournisseurs de secours (`LLM_2_*`, `LLM_3_*`…)
prennent le relais quand le premier atteint sa limite.

## Production

Luka tourne dans Docker sur un serveur, derrière Traefik : un conteneur pour le site, un pour le travailleur, PostgreSQL,
et une sauvegarde chiffrée chaque nuit hors du serveur. Fusionner une PR sur `main` suffit : la CI vérifie le code, puis
le déploiement publie les images et met le site à jour, avec retour automatique à la version précédente en cas d'échec.

Tout est décrit dans [deploy/README.md](deploy/README.md).

## Architecture

```
src/
  app/                    pages (site public, application, console d'administration) et routes API
  components/             interface (formulaire de collecte, tableau de résultats, fiches, console…)
  db/schema.ts            tables : comptes, collectes, lignes, base commune (kb_entities…), corrections, llm_usage…
  lib/engine.ts           moteur : analyser la demande → sources structurées → recherche web → extraire → fusionner
  lib/worker.ts           file d'attente des collectes, actualisations, revérification de nuit
  lib/kb.ts               base commune : ajout, fusion des valeurs, recherche, confiance
  lib/reverify.ts         revérification des fiches à leur source
  lib/llm.ts              client du modèle, compatible OpenAI (réessais, fournisseurs de secours)
  lib/connectors/         sources : OpenStreetMap, Wikidata, OpenAlex, statistiques, Tavily, sites web, Apify
  lib/quotas.ts           limites et garde-fous
  lib/config.ts           paramètres lus depuis l'environnement
qualite/                  examen de qualité des collectes (npm run qualite)
deploy/                   production : compose.yaml, déploiement, sauvegarde
```

**Ajouter une source** : créer un connecteur qui respecte l'interface `Connector` de `src/lib/connectors/types.ts`.

## Feuille de route

- Paiement Premium par Mobile Money (MTN, Airtel)
- Export Excel et carte des résultats
- Remplissage de la base commune directement depuis les sources ouvertes, dédoublonnage des lieux par position et téléphone
- Modèles de collecte réutilisables, envoi vers une base externe ou un webhook

## Contribuer

Les contributions sont les bienvenues : lis [CONTRIBUTING.md](CONTRIBUTING.md) pour installer Luka, proposer un
changement et connaître les règles du projet. Pour corriger ou ajouter des données, pas besoin de GitHub : passe par
la page **Contribuer** de l'application.

## Licence

Luka est un logiciel libre, publié sous licence [GNU Affero General Public License v3](LICENSE) (AGPL-3.0).
Tu peux l'utiliser, l'étudier, le modifier et le redistribuer. Si tu proposes une version modifiée de Luka à d'autres
personnes, y compris en ligne, tu dois publier son code source sous la même licence.

Les données de la base commune gardent la licence de leur source (par exemple ODbL pour OpenStreetMap), indiquée sur
chaque fiche.
