#!/bin/bash
# Essai des migrations du module Commerce sur un PostgreSQL local jetable
# (jamais sur la prod) : règles du stock, droits, puis 20 réservations
# simultanées des 3 dernières pièces.   bash tests/sql/essai.sh
set -e
cd "$(dirname "$0")/../.."
B=$(ls -d /usr/lib/postgresql/*/bin | tail -1)
D=$(mktemp -d /var/tmp/essai-sql-XXXX)
chown postgres "$D"
trap 'su postgres -c "$B/pg_ctl -D $D/d -m immediate stop" >/dev/null 2>&1 || true; rm -rf "$D"' EXIT
su postgres -c "$B/initdb -D $D/d -A trust >/dev/null && $B/pg_ctl -D $D/d -o '-p 5544 -k $D' -l $D/log -w start >/dev/null"
P="psql -h $D -p 5544 -U postgres -qAt"
$P -c 'set client_min_messages = warning' -f tests/sql/commerce.sql 2> >(grep -v NOTICE >&2)
for i in $(seq 20); do
  # Une fois sur deux dans l'ordre inverse : aucun interblocage attendu.
  $P -c "select commerce_reserver('00000000-0000-4000-8000-000000000001', 'live', gen_random_uuid(), (select jsonb_agg(jsonb_build_object('variante_id', id, 'quantite', 1) order by case when $i % 2 = 0 then sku else reverse(sku) end) from commerce_variantes where sku in ('LIVE', 'LIVE-M')), null) ->> 'ok'" >> "$D/r" &
done
wait $(jobs -p)
OK=$(grep -c true "$D/r"); KO=$(grep -c false "$D/r")
R=$($P -c "select string_agg(sku || '=' || stock || '/' || reserve, ' ' order by sku) from commerce_variantes where sku like 'LIVE%'")
echo "20 réservations simultanées de 3 pièces : $OK acceptées, $KO refusées ; stock/réservé : $R"
[ "$OK" = 3 ] && [ "$KO" = 17 ] && [ "$R" = "LIVE=3/3 LIVE-M=100/3" ] && echo "SQL : tout est bon."
