# Planner – Deploy-Branch

Automatisch geschrieben von `.github/workflows/release.yml`. Nicht von Hand ändern.

- Image: `ghcr.io/lucakuehne/planner:sha-2907d5a`
- Digest: `sha256:5c4c861016198f472ec2b61ab8d298be8deedf6dc0dc5276739a1facccd6aa99`
- Quelle: https://github.com/lucakuehne/planner/commit/2907d5ac0d00a36a92e7621d7c6f551175a071ad

Portainer zieht eine der beiden Dateien aus diesem Branch:

- `docker-compose.yml`: Reverse Proxy direkt auf dem Host, App auf einem Host-Port.
- `docker-compose.proxy-netz.yml`: Reverse Proxy als Container, App in dessen Netz.

Rollback: den letzten Commit hier mit `git revert` zurücknehmen und pushen
(gilt bis zum nächsten Push auf main). Anleitung: `docs/betrieb.md` auf main.
