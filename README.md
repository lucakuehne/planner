# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-9cd2765`
- Digest: `sha256:24a3961fdd576699c2148cefbc7e27e30b04bba75c4dc6f4a6db91bb7f78f6ba`
- Quelle: https://github.com/lucakuehne/planner/commit/9cd2765a96ab5f430b540b63f5a4c1c6d5405d1a

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
