# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-6560c82`
- Digest: `sha256:a200ea7fbcacf5a713c295e1923a363a21d0820599afb6e6af4485fe9c7f83a8`
- Quelle: https://github.com/lucakuehne/planner/commit/6560c82066947976427caa3c444598911ecd774b

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
