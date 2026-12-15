# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-327e2d9`
- Digest: `sha256:5e0dddd3568e12fe8362ee18e8d24e4f115c390e540b19541199a9fe9494939d`
- Quelle: https://github.com/lucakuehne/planner/commit/327e2d90ab175a9f10ce8b3dfd0838549ce0ed44

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
