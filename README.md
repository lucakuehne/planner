# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-3396a5e`
- Digest: `sha256:4ac424bae2fbf6ae3d241c9460361a872204ba53e50447b6f2aabaad81fc377e`
- Quelle: https://github.com/lucakuehne/planner/commit/3396a5e51dee4bf3607c1d5435de8c6a876605b0

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
