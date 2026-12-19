#!/bin/bash
# n8n compartido - FaltaUno
# Doble click para levantar n8n + tunel. Enter (o Ctrl+C) para exportar, pushear y apagar.

# --- Carpeta del repo: la del script, o la ruta por defecto ---
REPO_DEFAULT="$HOME/Documents/FaltaUno/FaltaUno-API"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$SCRIPT_DIR/docker-compose.yml" ] && [ -d "$SCRIPT_DIR/n8n" ]; then
  REPO="$SCRIPT_DIR"
else
  REPO="$REPO_DEFAULT"
fi
cd "$REPO" || { echo "❌ No encuentro el repo en $REPO"; read -r -p "Enter para cerrar"; exit 1; }

BOLD=$'\e[1m'; GREEN=$'\e[32m'; YELLOW=$'\e[33m'; RED=$'\e[31m'; RESET=$'\e[0m'
paso() { echo; echo "${BOLD}▶ $1${RESET}"; }
falla() { echo "${RED}❌ $1${RESET}"; read -r -p "Enter para cerrar"; exit 1; }

echo "${BOLD}n8n compartido - FaltaUno${RESET}  ($REPO)"
echo "${YELLOW}⚠️  ¿Avisaste en el grupo? Uno a la vez.${RESET}"
read -r -p "Enter para seguir (Ctrl+C para cancelar) "

[ -f n8n/.env ] || falla "Falta n8n/.env. Pedíselo al equipo por privado."

# --- n8n/.env completo: sin estos datos n8n usa su base LOCAL (sin credenciales ni flujos del equipo) ---
for VAR in DB_TYPE DB_POSTGRESDB_HOST DB_POSTGRESDB_PORT DB_POSTGRESDB_DATABASE DB_POSTGRESDB_USER \
           DB_POSTGRESDB_PASSWORD DB_POSTGRESDB_SCHEMA N8N_ENCRYPTION_KEY; do
  VAL="$(grep -E "^${VAR}=" n8n/.env | tail -1 | cut -d= -f2- | tr -d '\r')"
  [ -n "$VAL" ] || falla "En n8n/.env falta el valor de ${VAR}. Copialo del gestor de contraseñas."
done
grep -qE '^DB_TYPE=postgresdb' n8n/.env || falla "En n8n/.env, DB_TYPE tiene que ser postgresdb."
command -v cloudflared >/dev/null || falla "No tenés cloudflared. Instalalo con: brew install cloudflared"

# --- Docker ---
paso "Verificando Docker"
if ! docker info >/dev/null 2>&1; then
  echo "Abriendo Docker Desktop..."
  open -a Docker
  for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 2; done
  docker info >/dev/null 2>&1 || falla "Docker no arrancó."
fi

# --- git pull ---
paso "git pull (rama: $(git branch --show-current))"
git pull || falla "git pull falló. Resolvelo a mano y volvé a correr el script."

# --- n8n ---
paso "Levantando n8n"
docker compose up -d n8n || falla "No pude levantar n8n."
echo -n "Esperando a que responda"
for _ in $(seq 1 60); do
  curl -fs http://localhost:5678/healthz >/dev/null 2>&1 && break
  echo -n "."; sleep 2
done
echo
curl -fs http://localhost:5678/healthz >/dev/null 2>&1 || falla "n8n no responde en localhost:5678. Mirá: docker compose logs n8n"

# --- Confirmar que usa la base compartida (si no, las credenciales aparecen como "missing") ---
DB_EN_USO="$(docker compose exec -T n8n printenv DB_TYPE 2>/dev/null | tr -d '\r')"
if [ "$DB_EN_USO" != "postgresdb" ]; then
  docker compose stop n8n >/dev/null
  falla "n8n arrancó con su base LOCAL, no con la compartida: ahí no están las credenciales ni los flujos. Lo apagué. Revisá n8n/.env y probá de nuevo."
fi
echo "${GREEN}✅ n8n arriba (base compartida) en http://localhost:5678${RESET}"
open http://localhost:5678

# --- Tunel ---
paso "Abriendo túnel de cloudflared"
LOG="$(mktemp -t cloudflared)"
cloudflared tunnel --url http://localhost:5678 >"$LOG" 2>&1 &
TUNNEL_PID=$!
URL=""
for _ in $(seq 1 30); do
  URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -1)"
  [ -n "$URL" ] && break; sleep 1
done
if [ -n "$URL" ]; then
  echo "$URL" | pbcopy
  echo "${GREEN}🌐 URL para compartir: ${BOLD}$URL${RESET}  (ya está copiada, pegala en el grupo)"
else
  echo "${YELLOW}No pude leer la URL del túnel. Log: $LOG${RESET}"
fi

# --- Cierre: exportar, commit, push, apagar ---
YA_CERRO=0
cerrar() {
  [ "$YA_CERRO" = 1 ] && return; YA_CERRO=1
  trap - INT TERM HUP
  paso "Cerrando túnel"
  kill "$TUNNEL_PID" 2>/dev/null

  paso "Exportando workflows"
  if npm run n8n:exportar; then
    git add n8n/
    if git diff --cached --quiet; then
      echo "Sin cambios en los workflows, no hay nada para commitear."
    else
      git commit -m "n8n: exportar workflows" && git push \
        && echo "${GREEN}✅ Workflows pusheados${RESET}" \
        || echo "${RED}❌ Falló el commit/push. Revisalo a mano.${RESET}"
    fi
  else
    echo "${RED}❌ Falló el export. NO apago n8n para que no pierdas nada.${RESET}"
    read -r -p "Enter para cerrar"; exit 1
  fi

  paso "Apagando n8n"
  docker compose stop n8n
  echo
  echo "${GREEN}${BOLD}✅ Listo. Avisá en el grupo que liberaste n8n.${RESET}"
  read -r -p "Enter para cerrar"
  exit 0
}
trap cerrar INT TERM HUP

echo
echo "${YELLOW}⚠️  No edites un workflow que otro tenga abierto.${RESET}"
read -r -p "${BOLD}Cuando termines, apretá Enter para exportar, pushear y apagar...${RESET} "
cerrar
