#!/usr/bin/env bash
# Sauvegarde chiffrée hors du serveur, chaque nuit (luka-backup.timer) : pg_dump → age → Backblaze B2 (API S3).
# Le serveur ne détient que la clé publique age : il chiffre mais ne peut pas relire ses sauvegardes.
# La rétention (7 quotidiennes, 4 hebdomadaires, 6 mensuelles) est appliquée par les règles du compartiment,
# et la clé du serveur n'a pas le droit de supprimer : un pirate du serveur ne peut pas effacer les copies.
# Les sauvegardes locales de backups/ (conteneur « backup ») restent la voie rapide pour restaurer.
set -euo pipefail
umask 077

cd "$(dirname "$(readlink -f "$0")")"

[[ -f backup.env ]] || { echo "backup.env manquant : voir deploy/README.md" >&2; exit 2; }
. ./backup.env
: "${AGE_RECIPIENT:?}" "${S3_ENDPOINT:?}" "${S3_BUCKET:?}" "${S3_KEY_ID:?}" "${S3_SECRET:?}"
# Préfixe facultatif (« luka/ ») pour partager un compartiment avec un autre projet
prefix_root=${S3_PREFIX:-}

export RCLONE_CONFIG_BACKUP_TYPE=s3
export RCLONE_CONFIG_BACKUP_PROVIDER=Other
export RCLONE_CONFIG_BACKUP_ENDPOINT=$S3_ENDPOINT
export RCLONE_CONFIG_BACKUP_ACCESS_KEY_ID=$S3_KEY_ID
export RCLONE_CONFIG_BACKUP_SECRET_ACCESS_KEY=$S3_SECRET
export RCLONE_CONFIG_BACKUP_NO_CHECK_BUCKET=true

work=$(mktemp -d "$PWD/.sauvegarde.XXXXXX")
trap 'rm -rf "$work"' EXIT

name=luka-$(date -u +%Y-%m-%dT%H%M%SZ).dump.age
file=$work/$name

docker compose --env-file .env --env-file .version exec -T db \
    pg_dump -U luka -d luka --format=custom | age -r "$AGE_RECIPIENT" -o "$file"
[[ -s $file ]] || { echo "Sauvegarde vide." >&2; exit 1; }

prefixes=(quotidienne)
[[ $(date -u +%u) == 7 ]] && prefixes+=(hebdomadaire)
[[ $(date -u +%d) == 01 ]] && prefixes+=(mensuelle)

for prefix in "${prefixes[@]}"; do
    rclone copyto "$file" "backup:$S3_BUCKET/$prefix_root$prefix/$name"
done

if [[ -n ${HEARTBEAT_URL:-} ]]; then
    curl -fsS --max-time 15 --retry 3 -o /dev/null "$HEARTBEAT_URL"
fi

echo "Sauvegarde envoyée : $name ($(du -h "$file" | cut -f1)) vers ${prefixes[*]}."
