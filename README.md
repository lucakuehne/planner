# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-d1482ba`
- Digest: `sha256:bd94b9018d4400abc1df67f39e8f0ea0c59cef6c873d01dff2c9548635cbe319`
- Quelle: https://github.com/lucakuehne/planner/commit/d1482ba0376d36cfe6330d9f8940174c860a6710

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
