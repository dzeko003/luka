#!/usr/bin/env bash
# Test de restauration, sur un poste qui détient la clé privée age. Restaure dans une base jetable et
# n'approche jamais le serveur.
#   deploy/restore-test.sh <fichier.dump.age> <fichier de clé age>
set -euo pipefail

backup=${1:?fichier de sauvegarde manquant}
identity=${2:?fichier de clé manquant}
[[ -r $backup ]] || { echo "Illisible : $backup" >&2; exit 2; }
[[ -r $identity ]] || { echo "Illisible : $identity" >&2; exit 2; }

container=luka-restauration-$$
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT
started=$SECONDS

docker run -d --name "$container" -e POSTGRES_DB=luka -e POSTGRES_USER=luka \
    -e POSTGRES_PASSWORD=jetable --tmpfs /var/lib/postgresql/data postgres:17-alpine >/dev/null

# Le premier démarrage redémarre le serveur : on attend la connexion TCP, ouverte seulement après.
for _ in $(seq 1 60); do
    docker exec "$container" pg_isready -h 127.0.0.1 -U luka -d luka >/dev/null 2>&1 && break
    sleep 1
done
docker exec "$container" pg_isready -h 127.0.0.1 -U luka -d luka >/dev/null

age -d -i "$identity" "$backup" |
    docker exec -i "$container" pg_restore -U luka -d luka --no-owner --exit-on-error

psql_value() { docker exec "$container" psql -U luka -d luka -At -c "$1"; }

tables=$(psql_value "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")
[[ $tables -gt 0 ]] || { echo "Aucune table restaurée." >&2; exit 1; }

echo "Lignes par table :"
for table in $(psql_value "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1"); do
    printf '  %-40s %s\n' "$table" "$(psql_value "SELECT count(*) FROM \"$table\"")"
done

echo "Restauration réussie : $tables tables, $((SECONDS - started)) s."
