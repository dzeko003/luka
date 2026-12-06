# Contribuer à Luka

Merci de vouloir aider Luka ! Ce guide explique comment proposer une amélioration du code.

> **Tu veux corriger ou ajouter des données** (un lieu, une organisation, une fiche fausse) ? Pas besoin de GitHub :
> passe par l'application, page **Contribuer**, ou écris-nous depuis la fiche concernée sur la page **Explorer**.

## Avant de commencer

- **Une petite correction** (faute, bug évident) : ouvre directement une pull request.
- **Un changement plus important** (nouvelle source de données, nouvel écran, changement de comportement) : ouvre d'abord
  une issue pour en discuter. Ça évite de travailler pour rien si la direction ne convient pas.
- Les issues marquées `good first issue` sont un bon point de départ.

## Installer Luka en local

Prérequis : Node.js 22 ou plus récent, et Docker.

```bash
npm install
cp .env.example .env.local      # puis remplir les clés (voir le README)
npm run db:up                   # PostgreSQL local (port 5544)
node scripts/migrate.mjs        # crée les tables
npm run dev                     # http://localhost:3000
```

Une clé gratuite de modèle (Groq, par exemple) suffit pour lancer des collectes. Les autres clés sont facultatives :
sans elles, les sources correspondantes sont simplement désactivées. Ne commite jamais `.env.local`.

> Luka utilise Next.js 16, dont certaines conventions diffèrent des versions précédentes. La documentation de la version
> installée se trouve dans `node_modules/next/dist/docs/`.

## Proposer un changement

1. Fais un fork du dépôt, puis crée une branche depuis `main` : `feat/nom-court`, `fix/nom-court`, `docs/nom-court`…
2. Garde chaque pull request centrée sur un seul sujet.
3. Vérifie avant d'envoyer, comme le fait l'intégration continue :

   ```bash
   npm run typecheck
   npm run lint
   npm run build
   ```

4. Tu as modifié `src/db/schema.ts` ? Génère la migration avec `npm run db:generate` et commite le fichier créé dans
   `drizzle/`.
5. Tu as touché à la collecte (sources, extraction, plan de recherche) ? Lance l'examen de qualité, `npm run qualite`,
   et indique le résultat dans la pull request.
6. Écris tes messages de commit au format [Conventional Commits](https://www.conventionalcommits.org/fr/), en anglais :
   `feat(stats): read crop production from FAOSTAT`, `fix(explorer): keep the city filter on the next page`.
7. Dans la pull request, explique ce qui change, pourquoi, et comment tu l'as vérifié.

## Règles du projet

- **Les textes visibles par les utilisateurs sont en français**, simples et sans jargon.
- **Chaque donnée garde sa source.** Luka n'invente jamais une valeur : une ligne sans source vérifiable est marquée
  « à vérifier ».
- **Pas de données personnelles dans la base commune.** Une personne n'y apparaît que par son identité professionnelle
  publique (fonction, affiliation, page de profil). Les données issues de Google Maps n'y entrent pas.
- **Respect des sources.** Une nouvelle source doit autoriser la réutilisation de ses données (licence ou conditions
  d'utilisation) et être interrogée raisonnablement (limites de débit, identification du client).
- **Aucun secret dans le code** : clés, mots de passe et adresses de base de données passent par les variables
  d'environnement (documentées dans `.env.example`).

## Signaler une faille de sécurité

N'ouvre pas d'issue publique. Écris à l'adresse de contact indiquée dans les conditions d'utilisation du site, en
décrivant le problème et comment le reproduire. Nous te répondrons avant toute publication.

## Licence des contributions

Luka est publié sous licence [GNU AGPL v3](LICENSE). En proposant une contribution, tu confirmes que tu en es l'auteur
(ou que tu as le droit de la partager) et tu acceptes :

- qu'elle soit publiée sous cette même licence ;
- que le responsable du projet puisse aussi la distribuer sous d'autres conditions, par exemple une licence commerciale
  accordée à une entreprise. Cela permet de financer le projet tout en gardant Luka libre et gratuit pour la
  communauté.
