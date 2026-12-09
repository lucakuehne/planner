# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-bc9b5f6`
- Digest: `sha256:67fb409106fe2a4b4115ea85704b8d5783da579db08583d2c9195822d9155c01`
- Quelle: https://github.com/lucakuehne/planner/commit/bc9b5f6bb1395a5ae19f37c7eb1e52924b849918

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
