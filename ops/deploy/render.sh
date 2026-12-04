#!/usr/bin/env sh
# Erzeugt aus der Vorlage die beiden Stack-Dateien für den Branch «deploy».
#
#   sh ops/deploy/render.sh <image:tag> <zielverzeichnis>
#
# - docker-compose.yml             App veröffentlicht einen Host-Port
#                                  (Vorgabe 127.0.0.1:8080), für einen Proxy
#                                  direkt auf dem Host.
# - docker-compose.proxy-netz.yml  Kein Host-Port; die App hängt zusätzlich im
#                                  Docker-Netz des Reverse Proxys (PROXY_NETWORK)
#                                  und ist dort als «planner:3000» erreichbar.
#                                  Für NPM, Traefik & Co. im Container.
#
# Benutzt von .github/workflows/release.yml und beim lokalen Test.
set -eu

IMAGE_REF="${1:?Aufruf: render.sh <image:tag> <zielverzeichnis>}"
OUT="${2:?Aufruf: render.sh <image:tag> <zielverzeichnis>}"
DIR="$(cd "$(dirname "$0")" && pwd)"
TEMPLATE="$DIR/docker-compose.yml"
PLACEHOLDER='ghcr.io/OWNER/planner:TAG'

grep -q "image: ${PLACEHOLDER}\$" "$TEMPLATE" || {
  echo "Platzhalter ${PLACEHOLDER} fehlt in der Vorlage." >&2
  exit 1
}
grep -q '# >>> zugang' "$TEMPLATE" && grep -q '# <<< zugang' "$TEMPLATE" || {
  echo "Marken «# >>> zugang» / «# <<< zugang» fehlen in der Vorlage." >&2
  exit 1
}

mkdir -p "$OUT"

sed "s#${PLACEHOLDER}#${IMAGE_REF}#" "$TEMPLATE" > "$OUT/docker-compose.yml"

# Variante mit Proxy-Netz: den Port-Block durch die Netzanbindung ersetzen
# und das externe Netz anhängen.
sed "s#${PLACEHOLDER}#${IMAGE_REF}#" "$TEMPLATE" | awk '
  /# >>> zugang/ {
    print "    # Kein Host-Port: der Proxy erreicht die App über sein Docker-Netz"
    print "    # unter http://planner:3000."
    print "    networks:"
    print "      default: {}"
    print "      proxy:"
    print "        aliases: [planner]"
    skip = 1
    next
  }
  /# <<< zugang/ { skip = 0; next }
  !skip { print }
  END {
    print ""
    print "networks:"
    print "  proxy:"
    print "    # Das bestehende Netz des Reverse Proxys, z. B. «npm_default» oder «proxy»"
    print "    # (docker network ls). Der Stack legt es nicht an und löscht es nicht."
    print "    external: true"
    print "    name: ${PROXY_NETWORK:?PROXY_NETWORK fehlt (Docker-Netz des Reverse Proxys)}"
  }
' > "$OUT/docker-compose.proxy-netz.yml"

for f in "$OUT/docker-compose.yml" "$OUT/docker-compose.proxy-netz.yml"; do
  grep -q "image: ${IMAGE_REF}\$" "$f" || {
    echo "Image-Referenz fehlt in $f." >&2
    exit 1
  }
done
if grep -q 'ports:' "$OUT/docker-compose.proxy-netz.yml"; then
  echo "Die Variante mit Proxy-Netz darf keinen Host-Port veröffentlichen." >&2
  exit 1
fi
