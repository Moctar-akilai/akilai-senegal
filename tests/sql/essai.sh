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
[ "$OK" = 3 ] && [ "$KO" = 17 ] && [ "$R" = "LIVE=3/3 LIVE-M=100/3" ]
# Survente : 30 clients confirment en même temps une commande des 4 dernières
# pièces, dans deux transactions séparées comme le serveur (réservation, puis
# commande) ; une commande acceptée sur deux est refusée aussitôt.
$P -c "select commerce_enregistrer_produits('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b1', jsonb_build_array(essai_produit('Sac', jsonb_build_array(essai_variante('S', 'SAC', 4)))), true, 'inventaire', null)" >/dev/null
commander() {
  ID=$(cat /proc/sys/kernel/random/uuid)
  O=$($P -c "select commerce_reserver('00000000-0000-4000-8000-000000000001', 'commande', '$ID', (select jsonb_build_array(jsonb_build_object('variante_id', id, 'quantite', 1)) from commerce_variantes where sku = 'SAC'), now() + interval '10 minutes') ->> 'ok'")
  if [ "$O" = true ]; then $P -c "insert into restaurant_commandes(id, gestionnaire_id, etablissement_id, statut) values ('$ID', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b1', 'nouvelle')"; echo "$ID" >> "$D/c"; fi
}
for i in $(seq 30); do commander & done
wait $(jobs -p)
N=$(wc -l < "$D/c"); R=$($P -c "select stock || '/' || reserve from commerce_variantes where sku = 'SAC'")
echo "30 commandes simultanées de 4 pièces : $N enregistrées ; stock/réservé : $R"
[ "$N" = 4 ] && [ "$R" = "4/4" ]
# Les 4 changent de statut en même temps : 2 refusées, 2 livrées.
i=0; for ID in $(cat "$D/c"); do i=$((i+1)); S=$([ $((i % 2)) = 0 ] && echo refusee || echo terminee); $P -c "update restaurant_commandes set statut = '$S' where id = '$ID'" & done
wait $(jobs -p)
R=$($P -c "select stock || '/' || reserve from commerce_variantes where sku = 'SAC'")
echo "2 refusées et 2 livrées ensemble : stock/réservé : $R"
[ "$R" = "2/0" ] && echo "SQL : tout est bon."
