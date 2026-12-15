# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-759a32a`
- Digest: `sha256:28053f26bef4dcf9fd805c038a72002e683ab881b22b483a2be0a99957ec487b`
- Quelle: https://github.com/lucakuehne/planner/commit/759a32a6b1b52adbb9aa6cbe3c720988c391f6f1

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
