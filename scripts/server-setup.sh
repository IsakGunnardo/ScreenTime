#!/usr/bin/env bash
# Engångsinstallation av ScreenTime på servern (HostUp). Kör som root i repots mapp:
#
#   git clone https://github.com/IsakGunnardo/ScreenTime.git ~/ScreenTime
#   cd ~/ScreenTime && scripts/server-setup.sh
#
# Gör:
#   1. skapar .env (frågar efter Anthropic-nyckel, väljer ledig port, binder till 127.0.0.1)
#   2. kontrollerar att domänen pekar på servern
#   3. lägger till domänen i Caddy (eller nginx + certbot) och laddar om, med backup
#   4. bygger och startar containern
#   5. skapar (om du vill) en låst SSH-nyckel för automatisk deploy från GitHub
#
# Säkert att köra igen: steg som redan är gjorda hoppas över.
{
set -euo pipefail
cd "$(dirname "$0")/.."
REPO_DIR="$(pwd)"
DOMAIN="${1:-skarmtid.familjplaneringen.se}"

say()  { printf '\n\033[1;35m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m✗\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Kör som root (sudo -i först)."
command -v docker >/dev/null || fail "Docker saknas på servern."
docker compose version >/dev/null 2>&1 || fail "docker compose saknas på servern."

# ---------- 1. .env ----------
say "Konfiguration (.env)"
if [ -f .env ]; then
  echo "Finns redan, rörs inte."
else
  port_free() { ! ss -ltnH "sport = :$1" | grep -q .; }
  PORT=8090
  while ! port_free "$PORT"; do PORT=$((PORT + 1)); done
  echo "Klistra in Anthropic API-nyckeln för AI-kollen (Enter = hoppa över, AI-koll av):"
  read -rs KEY || KEY=""
  umask 077
  cat > .env <<EOF
ANTHROPIC_API_KEY=$KEY
BIND=127.0.0.1
HOST_PORT=$PORT
TRUST_PROXY=true
EOF
  echo "Skapad. Appen lyssnar på 127.0.0.1:$PORT."
fi
PORT="$(grep -E '^HOST_PORT=' .env | cut -d= -f2)"
[ -n "$PORT" ] || fail ".env saknar HOST_PORT."

# ---------- 2. DNS ----------
say "Kontrollerar DNS för $DOMAIN"
SERVER_IP="$(curl -4 -fsS --max-time 5 https://ifconfig.me || true)"
DNS_IP="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}' || true)"
if [ -z "$DNS_IP" ]; then
  warn "$DOMAIN pekar inte någonstans än."
  warn "Lägg till en A-post hos din DNS-leverantör:  skarmtid  →  ${SERVER_IP:-<serverns IP>}"
  warn "HTTPS-certifikatet kan inte utfärdas förrän den finns. Kör skriptet igen när den slagit igenom."
elif [ -n "$SERVER_IP" ] && [ "$DNS_IP" != "$SERVER_IP" ]; then
  warn "$DOMAIN pekar på $DNS_IP, men servern har $SERVER_IP. Rätta A-posten."
else
  echo "OK: $DOMAIN → $DNS_IP"
fi

# ---------- 3. Omvänd proxy ----------
say "Omvänd proxy"
STAMP="$(date +%Y%m%d-%H%M%S)"
PROXY_DIR="${PROXY_DIR:-/opt/proxy}"
PROXY_RELOAD=""
if [ -d "$PROXY_DIR/sites" ] && docker ps --format '{{.Names}}' | grep -qx caddy; then
  # Caddy i Docker (/opt/proxy): apparna ansluter till nätverket "web" och nås via containernamn.
  if [ ! -f docker-compose.override.yml ]; then
    printf '%s\n' \
      'services:' \
      '  api:' \
      '    networks: [default, web]' \
      'networks:' \
      '  web:' \
      '    external: true' > docker-compose.override.yml
    echo "Skapade docker-compose.override.yml (ansluter till nätverket web)."
  fi
  SITE="$PROXY_DIR/sites/skarmtid.caddy"
  if [ -f "$SITE" ]; then
    echo "Caddy: $SITE finns redan, rörs inte."
  else
    printf '# ScreenTime (skärmtidsappen), tillagd av scripts/server-setup.sh %s\n%s {\n\tencode zstd gzip\n\treverse_proxy screentime:5080\n}\n' \
      "$STAMP" "$DOMAIN" > "$SITE"
    echo "Caddy: skapade $SITE"
  fi
  PROXY_RELOAD=1
elif systemctl is-active --quiet caddy 2>/dev/null && [ -f /etc/caddy/Caddyfile ]; then
  CF=/etc/caddy/Caddyfile
  if grep -qE "^[[:space:]]*${DOMAIN//./\\.}[[:space:]]*\{" "$CF"; then
    echo "Caddy: $DOMAIN finns redan i $CF, rörs inte."
  else
    cp "$CF" "$CF.bak-$STAMP"
    cat >> "$CF" <<EOF

# ScreenTime (skärmtidsappen), tillagd av scripts/server-setup.sh $STAMP
$DOMAIN {
	encode zstd gzip
	reverse_proxy 127.0.0.1:$PORT
}
EOF
    if caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1; then
      systemctl reload caddy
      echo "Caddy: $DOMAIN tillagd och omladdad (backup: $CF.bak-$STAMP). HTTPS ordnas automatiskt."
    else
      cp "$CF.bak-$STAMP" "$CF"
      fail "Caddyfilen blev ogiltig, återställde backupen. Inget ändrat."
    fi
  fi
elif systemctl is-active --quiet nginx 2>/dev/null; then
  SITE=/etc/nginx/sites-available/screentime
  [ -d /etc/nginx/sites-available ] || SITE=/etc/nginx/conf.d/screentime.conf
  if [ -f "$SITE" ]; then
    echo "nginx: $SITE finns redan, rörs inte."
  else
    cat > "$SITE" <<EOF
# ScreenTime (skärmtidsappen), tillagd av scripts/server-setup.sh $STAMP
server {
    listen 80;
    server_name $DOMAIN;
    client_max_body_size 10m;   # bevisfoton (max 8 MB)
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_read_timeout 60s;  # AI-kollen kan ta några sekunder
    }
}
EOF
    [ -d /etc/nginx/sites-enabled ] && ln -sf "$SITE" /etc/nginx/sites-enabled/screentime
    if nginx -t >/dev/null 2>&1; then
      systemctl reload nginx
      echo "nginx: $DOMAIN tillagd."
    else
      rm -f "$SITE" /etc/nginx/sites-enabled/screentime
      fail "nginx-konfigurationen blev ogiltig, tog bort den igen. Inget ändrat."
    fi
  fi
  if command -v certbot >/dev/null && [ -n "${DNS_IP:-}" ]; then
    certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect --register-unsafely-without-email \
      || warn "certbot misslyckades. Kör senare: certbot --nginx -d $DOMAIN"
  else
    warn "Ingen HTTPS än. När DNS fungerar: certbot --nginx -d $DOMAIN"
  fi
else
  warn "Hittade varken Caddy eller nginx igång. Peka din proxy på 127.0.0.1:$PORT för $DOMAIN."
fi

# ---------- 4. Bygg och starta ----------
say "Bygger och startar ScreenTime"
chmod +x scripts/*.sh start.sh stop.sh 2>/dev/null || true
DEPLOY_BRANCH="$(git rev-parse --abbrev-ref HEAD)" scripts/deploy.sh
if [ -n "$PROXY_RELOAD" ]; then
  # Laddas om först nu, när containern är ansluten till nätverket web.
  if (cd "$PROXY_DIR" && docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile) >/dev/null 2>&1; then
    echo "Caddy omladdad. HTTPS ordnas automatiskt när DNS pekar rätt."
  else
    warn "Kunde inte ladda om Caddy. Kör: cd $PROXY_DIR && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile"
  fi
fi

# ---------- 5. Automatisk deploy från GitHub ----------
say "Automatisk deploy från GitHub"
if grep -q "$REPO_DIR/scripts/deploy.sh" ~/.ssh/authorized_keys 2>/dev/null; then
  echo "Deploynyckel finns redan, rörs inte."
else
  read -rp "Skapa en deploynyckel för GitHub Actions nu? [j/N] " yn
  if [[ "$yn" =~ ^[jJyY] ]]; then
    mkdir -p ~/.ssh && chmod 700 ~/.ssh
    KEY=~/.ssh/gh_actions_screentime
    rm -f "$KEY" "$KEY.pub"
    ssh-keygen -q -t ed25519 -N "" -C "github-actions-screentime" -f "$KEY"
    # Nyckeln får BARA köra deploy-skriptet: inget skal, inga tunnlar.
    echo "command=\"$REPO_DIR/scripts/deploy.sh\",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty $(cat "$KEY.pub")" >> ~/.ssh/authorized_keys
    SSH_PORT="$(sshd -T 2>/dev/null | awk '/^port /{print $2; exit}')"
    cat <<EOF

Lägg in de här på GitHub: IsakGunnardo/ScreenTime → Settings → Secrets and variables → Actions
──────────────────────────────────────────────────────────────────────
DEPLOY_HOST         $SERVER_IP
DEPLOY_USER         root
DEPLOY_PORT         ${SSH_PORT:-22}
DEPLOY_KNOWN_HOSTS  $SERVER_IP $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)
DEPLOY_SSH_KEY      (hela blocket nedan, inklusive BEGIN- och END-raderna)
EOF
    cat "$KEY"
    echo "──────────────────────────────────────────────────────────────────────"
    read -rp "Tryck Enter när du har kopierat nyckeln, så raderas den från servern. " _
    shred -u "$KEY"
    rm -f "$KEY.pub"
    echo "Raderad. Från och med nu driftsätts varje push till main automatiskt."
  else
    echo "Hoppar över. Uppdatera för hand med: cd $REPO_DIR && scripts/deploy.sh"
  fi
fi

say "Klart!  https://$DOMAIN"
}
