# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-ddf1a5a`
- Digest: `sha256:e0a5de83cdaaea480f3c49d4a8914f4b80101c43fd7aacfea959de5291767954`
- Quelle: https://github.com/lucakuehne/planner/commit/ddf1a5a3ac0f9fcdadfe8baf87d3a7d7ae8555ca

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
