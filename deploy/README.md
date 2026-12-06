# Production

Luka tourne dans Docker sur le serveur partagé avec Loba et Teka, dans `/home/berenis/luka`.
Traefik (`~/traefik`) écoute sur 80 et 443, obtient les certificats HTTPS et envoie chaque domaine
vers son projet d'après les labels de son `compose.yaml`.

```
~/luka/
  compose.yaml   ← copié depuis deploy/ à chaque mise en ligne
  deploy.sh      ← idem
  backup.sh      ← idem : sauvegarde chiffrée hors du serveur
  .env           ← secrets et clés des services (jamais versionné, droits 600)
  backup.env     ← accès au stockage des sauvegardes (jamais versionné, droits 600)
  .version       ← image en ligne (écrit par deploy.sh)
  backups/       ← sauvegarde quotidienne de la base, 14 jours, sur le serveur
```

| Conteneur | Rôle |
|---|---|
| `web` | le site (réseau `edge`, joint par Traefik ; aucun port ouvert) |
| `worker` | exécute les collectes (même image, sans trafic web) |
| `db` | PostgreSQL 17 (réseau interne, volume `luka_db-data`) |
| `backup` | `pg_dump` quotidien dans `backups/` |
| `migrate` | applique les migrations avant chaque mise en ligne, puis s'arrête |

## Comment une modification arrive en ligne

Workflow `.github/workflows/ci-cd.yml` :

1. **CI**, sur chaque PR et sur `main` : types, lint, migrations à jour, build de production.
2. **CD · Images**, sur `main` si la CI passe : images `luka-web` et `luka-migrate` sur ghcr.io.
3. **CD · Mise en ligne** : connexion SSH au serveur, `deploy.sh` télécharge les images, applique
   les migrations (en cas d'échec, rien ne change), remplace le site (retour à la version précédente
   s'il ne démarre pas) et remplace le travailleur sans couper les collectes en cours.

Fusionner une PR sur `main` suffit. Pour remettre en ligne sans nouveau commit :
onglet **Actions → CI/CD → Run workflow**, branche `main`.

## Clé SSH de GitHub

Dans `~/.ssh/authorized_keys` de `berenis`, la clé de GitHub est limitée à ce script :

```
command="/home/berenis/luka/deploy.sh",restrict ssh-ed25519 AAAA… luka-ci
```

Si elle fuitait, elle ne permettrait que de remettre en ligne une image de Luka publiée sur ghcr.io :
ni shell, ni sudo, ni redirection de port.

## GitHub (Settings → Secrets and variables → Actions)

| Type | Nom | Valeur |
|---|---|---|
| Secret | `VPS_SSH_KEY` | clé privée `luka-ci` |
| Secret | `VPS_KNOWN_HOSTS` | empreinte du serveur (`ssh-keyscan -t ed25519 <ip>`) |
| Variable | `VPS_HOST` | adresse IP du serveur ; sans elle, la CD ne tourne pas |
| Variable | `LUKA_DOMAIN` | `luka.berenismassamba.com` |
| Variable | `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `NEXT_PUBLIC_SENTRY_DSN` | clés publiques du navigateur |

## Exploitation

Sur le serveur, `cd ~/luka` :

```bash
dc() { docker compose --env-file .env --env-file .version "$@"; }
dc ps                                   # état des conteneurs
dc logs -f web worker                   # journaux
dc up -d --force-recreate web           # après une modification de .env…
dc up -d --force-recreate worker        # …et pour le travailleur (attend la fin de ses collectes)
./deploy.sh --run <sha complet> <utilisateur github>   # revenir à une version encore présente sur le serveur
gunzip -c backups/luka-XXXX.sql.gz | dc exec -T db psql -U luka luka   # restaurer une sauvegarde
```

## Sauvegarde hors du serveur

Les sauvegardes de `backups/` sont sur le même disque que la base : elles ne protègent pas d'une panne ou d'un
piratage du serveur. Chaque nuit à 0 h 30 UTC, `luka-backup.timer` lance `backup.sh`, qui chiffre une copie de la
base avec [age](https://age-encryption.org) et l'envoie sur Backblaze B2. Le serveur n'a que la clé publique : il ne
peut pas relire ses sauvegardes, et sa clé B2 n'a pas le droit de les supprimer.

1. **Compartiment B2.** Soit un compartiment dédié, soit celui de Teka avec `S3_PREFIX=luka/`. Il doit être
   **privé**, avec le verrouillage des objets activé (rétention par défaut de 7 jours) et ces règles de cycle de
   vie (ajoute `luka/` devant chaque préfixe dans un compartiment partagé) :

| Préfixe | Masquer après | Supprimer après masquage |
|---|---|---|
| `quotidienne/` | 8 jours | 1 jour |
| `hebdomadaire/` | 29 jours | 1 jour |
| `mensuelle/` | 186 jours | 1 jour |

2. **Clé B2 limitée au compartiment, sans droit de suppression**, créée avec l'outil en ligne de commande (`pipx
   install b2`) connecté avec la clé maîtresse, puis déconnecté avec `b2 account clear` :

```bash
b2 key create --bucket <compartiment> luka-serveur-sauvegarde listBuckets,listFiles,readFiles,writeFiles
```

3. **Clé age** sur ton poste (`age-keygen -o ~/luka-sauvegarde.key`), gardée hors du serveur, avec une copie dans
   un gestionnaire de mots de passe. Celle de Teka peut servir aux deux projets. Seule la clé publique (`age1…`)
   va sur le serveur.

4. **Sur le serveur**, `~/luka/backup.env` avec les droits 600 :

```bash
AGE_RECIPIENT=<clé publique age>
S3_ENDPOINT=https://s3.<région>.backblazeb2.com
S3_BUCKET=<compartiment>
S3_KEY_ID=<identifiant de la clé>
S3_SECRET=<secret de la clé>
S3_PREFIX=luka/            # seulement dans un compartiment partagé
HEARTBEAT_URL=<adresse de pulsation d'une sonde, facultatif>
```

5. **Minuterie**, une fois (`backup.sh` arrive avec chaque mise en ligne) :

```bash
sudo install -m 644 luka-backup.service luka-backup.timer /etc/systemd/system/   # copiés depuis deploy/systemd/
sudo systemctl daemon-reload && sudo systemctl enable --now luka-backup.timer
sudo systemctl start luka-backup.service && journalctl -u luka-backup.service -n 20   # premier essai
```

6. **Tester la restauration** chaque trimestre, sur ton poste : télécharge une sauvegarde depuis B2, puis
   `deploy/restore-test.sh luka-<date>.dump.age ~/luka-sauvegarde.key`. Le script restaure dans une base jetable et
   compte les lignes de chaque table.
