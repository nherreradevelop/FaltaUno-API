#!/usr/bin/env bash
set -euo pipefail
# Replica set local de un miembro: habilita las transacciones de CU07 sin borrar el volumen existente.
umask 077
head -c 756 /dev/urandom | base64 > /tmp/faltauno-mongo-key
chown mongodb:mongodb /tmp/faltauno-mongo-key
exec /usr/local/bin/docker-entrypoint.sh mongod --replSet rs0 --bind_ip_all --keyFile /tmp/faltauno-mongo-key
