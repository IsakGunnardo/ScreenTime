#!/usr/bin/env bash
# Körs på servern, av GitHub Actions via SSH eller för hand: scripts/deploy.sh
# Hämtar senaste main, bygger om containern och väntar tills appen svarar.
# Lokala filer som inte ligger i git (.env, docker-compose.override.yml) och datavolymen rörs inte.
{
set -euo pipefail
cd "$(dirname "$0")/.."
BRANCH="${DEPLOY_BRANCH:-main}"

echo "==> Hämtar $BRANCH"
git fetch --quiet origin "$BRANCH"
git checkout --quiet -B "$BRANCH" "origin/$BRANCH"

echo "==> Bygger och startar (första gången tar det några minuter)"
docker compose up -d --build

echo "==> Väntar på att appen svarar"
PORT=$(docker compose port api 5080 | awk -F: '{print $NF}')
for _ in $(seq 1 45); do
  if curl -fsS "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1; then
    echo "Klart: $(git log -1 --format='%h %s')"
    docker image prune -f >/dev/null
    exit 0
  fi
  sleep 2
done
echo "Appen svarade inte inom 90 sekunder. Senaste loggen:"
docker compose logs --tail 40
exit 1
}
