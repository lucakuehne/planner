# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-79b7ee7`
- Digest: `sha256:fd141be8351bdc75a3734f7ce118ab532638e0aadb7a139f6f1b8299b42a3bbc`
- Quelle: https://github.com/lucakuehne/planner/commit/79b7ee7c6d7ac5c3837f546da6063d745982fcb0

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
