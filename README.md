# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-0bba3e4`
- Digest: `sha256:748793c4905c1486c701837e41cc4f7179f4e6baaadb47660f5a0439feaaa0e4`
- Quelle: https://github.com/lucakuehne/planner/commit/0bba3e4408bf30d54e8ebd9bf8ca05d845efe28e

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
