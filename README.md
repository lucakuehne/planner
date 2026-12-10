# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-ba9d987`
- Digest: `sha256:fc3c3e581901a8b50b604571e8bb28a5644c9c9d8be8fab693fb6bb06d4a26ea`
- Quelle: https://github.com/lucakuehne/planner/commit/ba9d987b80cb6fec039ff97893a9aea47f7067cc

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
