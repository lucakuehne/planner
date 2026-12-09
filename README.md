# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-82dc9a0`
- Digest: `sha256:735e8b41685bb93aa5cba90d0dd9088c3cce03d839ed7793995d1257db6b3c10`
- Quelle: https://github.com/lucakuehne/planner/commit/82dc9a0490fa3b9cdedb87fa0da54ca4da643d17

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
