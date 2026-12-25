# Betrieb: GitHub → ghcr.io → Portainer

So kommt der Planner auf den Server und bleibt dort aktuell.

```
push auf main ──► GitHub Actions ──► Image in ghcr.io (sha-<kurz>, latest)
                       │
                       └─► Branch «deploy»: Stack-Dateien mit festem Tag
                                         ▲
Server: Portainer fragt alle 5 min nach ─┘  ──► zieht Image, startet Stack neu
```

- **Ein Image** `ghcr.io/<owner>/<repo>` (kleingeschrieben) enthält Backend **und** gebautes Frontend. Das Backend liefert die PWA unter derselben Herkunft wie die API aus.
- **Beim Start** laufen zuerst die Migrationen. Scheitert eine, startet die Anwendung nicht (der Container startet neu und versucht es wieder; im Log steht der Grund).
- **Portainer sieht nur den Branch `deploy`.** Den schreibt die CI erst, nachdem das Image mit genau diesem Tag gepusht ist. Ein halb fertiger Build kann also nie ausgerollt werden.
- **Kein TLS im Stack.** Der vorhandene Reverse Proxy terminiert HTTPS und leitet an die App weiter — entweder über sein Docker-Netz oder über einen nur lokal gebundenen Port (Abschnitt 4).

Die Bausteine im Repository:

| Datei                           | Zweck                                                                    |
| ------------------------------- | ------------------------------------------------------------------------ |
| `Dockerfile`, `.dockerignore`   | Mehrstufiger Build, Laufzeit als Benutzer `node`, Healthcheck            |
| `ops/deploy/docker-compose.yml` | Vorlage des Stacks (Platzhalter `ghcr.io/OWNER/planner:TAG`)             |
| `ops/deploy/render.sh`          | Erzeugt aus der Vorlage die zwei Stack-Varianten für den Branch `deploy` |
| `.github/workflows/release.yml` | Prüfen → Image bauen und pushen → Branch `deploy` schreiben              |

## 1. Repository anlegen und pushen

1. Auf GitHub ein **privates** Repository anlegen (ohne README, ohne `.gitignore`).
2. Lokal (der Workflow reagiert nur auf den Branch `main`; ein lokales `master` deshalb vorher umbenennen):

   ```bash
   git branch -M main
   git remote add origin https://github.com/<owner>/<repo>.git
   git push -u origin main
   ```

3. Unter _Settings → Actions → General → Workflow permissions_ genügt die Vorgabe «Read repository contents»: der Workflow fordert `packages: write` und `contents: write` selbst an, und zwar nur in den Jobs, die sie brauchen.

Der erste Push startet den Workflow **Release** (_Actions_-Reiter). Der erste Lauf dauert einige Minuten (inklusive API-Integrationstests), spätere dank Cache weniger. Danach gibt es:

- unter _Packages_ das Image `<repo>` mit den Tags `sha-<kurz>` und `latest`,
- den Branch `deploy` mit `docker-compose.yml`, `docker-compose.proxy-netz.yml` und einem kurzen README.

Was den Workflow auslöst:

- jeder Push auf `main`, ausser er ändert nur Doku (`docs/**`, `*.md`),
- ein manueller Start unter _Actions → Release → Run workflow_. Auf einem anderen Branch als `main` prüft er nur; Image und Branch `deploy` entstehen ausschliesslich aus `main`.

**Sichtbarkeit des Images:** Ein Paket, das aus einem privaten Repository gepusht wird, ist privat und mit dem Repository verknüpft (Label `org.opencontainers.image.source`). So bleibt es — Portainer meldet sich mit einem Token an (nächster Abschnitt).

## 2. Zugangstoken für Portainer

Portainer braucht Lesezugriff auf **zwei** Dinge: das Git-Repository (für den Branch `deploy`) und die Registry ghcr.io (für das Image). Dafür zwei Tokens mit je dem kleinsten nötigen Recht. Beide liegen auf dem Server in Portainer; wer sie dort abgreift, soll damit nichts schreiben können.

**Token 1 — Git (fine-grained, nur dieses Repository, nur lesen)**

_GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token_

- Name: z. B. `portainer-planner-git`
- Resource owner: das Konto bzw. die Organisation des Repositorys
- Repository access: **Only select repositories** → nur dieses Repository
- Permissions → Repository permissions: **Contents: Read-only** (Metadata: Read-only setzt GitHub selbst)

**Token 2 — Registry (classic, nur `read:packages`)**

_… → Personal access tokens → **Tokens (classic)** → Generate new token_

- Name: z. B. `portainer-planner-ghcr`
- Scope: **nur `read:packages`**

Warum hier «classic»: ghcr.io akzeptiert keine fine-grained Tokens. Mit `read:packages` allein kann das Token Images lesen, aber weder Code noch Pakete ändern.

Ablauf: nach eigenem Ermessen. Ein abgelaufenes Token lässt das Polling bzw. das Ziehen des Images still scheitern — eine Erinnerung setzen.

Bequemer, aber deutlich schwächer: ein einziges classic Token mit `repo` und `read:packages` für beides. `repo` erlaubt Schreiben in **alle** Repositories des Kontos, auch auf `main` dieses Repositorys — und damit über die CI bis in die Produktion. Davon wird abgeraten.

## 3. Portainer einrichten

### Registry

_Registries → Add registry → **Custom registry**_ (oder «GitHub», falls die Version es anbietet)

- Name: `ghcr`
- Registry URL: `ghcr.io`
- Authentication: an
- Username: GitHub-Benutzername
- Password: **Token 2** (Registry, `read:packages`)

### Stack aus Git

Zuerst die Variante wählen — sie hängt davon ab, wie der vorhandene Reverse Proxy läuft (Details in Abschnitt 4):

| Proxy läuft …                                       | Compose path                    |
| --------------------------------------------------- | ------------------------------- |
| als Container (Nginx Proxy Manager, Traefik, Caddy) | `docker-compose.proxy-netz.yml` |
| direkt auf dem Host (Paket, systemd)                | `docker-compose.yml`            |

_Stacks → Add stack → **Repository**_

| Feld                  | Wert                                                            |
| --------------------- | --------------------------------------------------------------- |
| Name                  | `planner`                                                       |
| Repository URL        | `https://github.com/<owner>/<repo>`                             |
| Repository reference  | `refs/heads/deploy`                                             |
| Compose path          | siehe Tabelle oben                                              |
| Authentication        | an — GitHub-Benutzername + **Token 1** (Git, nur lesen)         |
| GitOps updates        | an — Mechanism **Polling**, Fetch interval **5m**               |
| Re-pull image         | an (schadet nicht; App-Tag und Alpine-Version der DB sind fest) |
| Force redeployment    | aus                                                             |
| Environment variables | siehe unten                                                     |

Portainer vergleicht bei jedem Polling den Commit im Branch `deploy`. Hat er sich geändert, zieht es das neue Image und erstellt den Stack neu. Datenbank und Uploads liegen in benannten Volumes und bleiben erhalten.

### Umgebungsvariablen

Pflicht (der Stack startet ohne sie nicht):

| Variable             | Bedeutung                                                                                         | Erzeugen                                 |
| -------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `POSTGRES_PASSWORD`  | Datenbankpasswort. **Nur Buchstaben und Ziffern**, weil es in die Verbindungs-URL eingeht.        | `openssl rand -hex 32`                   |
| `PUBLIC_BASE_URL`    | Öffentliche Adresse, exakt wie im Browser, **mit `https://`**, ohne Schrägstrich am Ende          | z. B. `https://planner.example.ch`       |
| `JWT_ACCESS_SECRET`  | Signatur der Zugriffstoken, mindestens 16 Zeichen                                                 | `openssl rand -base64 48`                |
| `JWT_REFRESH_SECRET` | Signatur der Erneuerungstoken, **anders** als das vorige                                          | `openssl rand -base64 48`                |
| `PROXY_NETWORK`      | Nur bei `docker-compose.proxy-netz.yml`: Name des Docker-Netzes, in dem der Proxy-Container hängt | `docker network ls`, z. B. `npm_default` |

Optional (Vorgabe in Klammern):

| Variable                                                  | Bedeutung                                                                                                                                                |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLANNER_HTTP_PORT` (`8080`)                              | Nur `docker-compose.yml`: Host-Port, auf den der Proxy zeigt                                                                                             |
| `PLANNER_HTTP_BIND` (`127.0.0.1`)                         | Nur `docker-compose.yml`: Host-Adresse des Ports. `0.0.0.0` macht die App ohne TLS aus dem Internet erreichbar (siehe Abschnitt 4)                       |
| `ANTHROPIC_API_KEY` (leer)                                | Schlüssel für die Diktat-Erfassung; leer = Diktat aus. Empfehlungen in `.env.example`                                                                    |
| `DICTATION_MODEL`, `DICTATION_DAILY_LIMIT`                | Modell und Tageslimit des Diktats (`claude-sonnet-5-5`, `50`)                                                                                            |
| `DEEPGRAM_API_KEY` (leer)                                 | Mikrofon-Knopf im Diktat (Deepgram); leer = kein Mikrofon. Schlüssel mit Rolle **Member** anlegen, sonst 403 (Abschnitt «Diktat mit Mikrofon»)           |
| `DICTATION_VOICE_MAX_SECONDS` (`300`)                     | Höchstdauer einer Aufnahme mit dem Mikrofon, in Sekunden (30 bis 3600)                                                                                   |
| `DICTATION_VOICE_DAILY_MINUTES` (`60`)                    | Mikrofon-Minuten pro Zürcher Tag, ganze Installation (0 bis 1440; `0` sperrt das Mikrofon)                                                               |
| `PLACE_SEARCH_ENABLED` (`true`)                           | Ortssuche beim Anlegen eines Orts über OpenStreetMap (Photon; Nominatim nur auf «Genauer suchen»), ohne Schlüssel; `false` = aus (Abschnitt «Ortssuche») |
| `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL`, `INVITATION_TTL` | Gültigkeitsdauern (`15m`, `30d`, `7d`)                                                                                                                   |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`  | Web-Push. Der Versand ist noch nicht gebaut; leer lassen                                                                                                 |
| `TRASH_RETENTION_DAYS` (`30`)                             | Aufbewahrung im Papierkorb                                                                                                                               |
| `MAX_UPLOAD_BYTES` (`26214400`)                           | Obergrenze für Dateianhänge (vorbereitet, Anhänge sind noch nicht gebaut)                                                                                |
| `JOBS_ENABLED` (`true`)                                   | Hintergrundarbeit: Automatisierung, Erinnerungen, Briefing, «Schritt bereit». Bei `false` bleiben die Meldungen aus; «ab 11:10» stimmt trotzdem          |

E-Mail (SMTP) ist bewusst nicht vorgesehen und fehlt im Stack.

**`PUBLIC_BASE_URL` muss exakt stimmen.** Die Herkunftsprüfung vergleicht jede schreibende Anfrage mit dieser Adresse; weicht sie ab (anderer Host, `http` statt `https`, Port), scheitern Anmeldung und jede Änderung mit «Anfrage aus unerwarteter Herkunft abgelehnt». Der Start bricht ab, wenn sie nicht mit `https://` beginnt.

Die Geheimnisse leben nur in Portainer. Wer sie verliert, kann sie neu setzen: neue JWT-Geheimnisse melden alle Geräte ab, mehr nicht. Das Datenbankpasswort dagegen ist beim ersten Start in die Datenbank geschrieben worden; es später nur in Portainer zu ändern, sperrt die Anwendung aus (dann zusätzlich in der Datenbank mit `ALTER USER planner PASSWORD '…'` ändern).

### Diktat mit Mikrofon (Deepgram)

Optional. Mit `DEEPGRAM_API_KEY` erscheint im Diktat-Feld ein Mikrofon-Knopf: Der Text läuft live ins Feld (`docs/spec-diktat-stimme.md`). Ton und Text gehen direkt vom Gerät zu Deepgram; der Server gibt nur kurzlebige Token aus (`POST https://api.deepgram.com/v1/auth/grant`) und zählt die Minuten in der Tabelle `dictation_voice_sessions`.

- **Schlüssel:** In der Deepgram-Console einen API-Schlüssel mit der Rolle **Member** anlegen. Mit einer schwächeren Rolle lehnt Deepgram die Token-Ausgabe mit 403 «Insufficient permissions» ab; das Gerät meldet dann «Deepgram lehnt den Schlüssel ab».
- **CSP:** `connect-src` erlaubt `wss://api.deepgram.com` nur, wenn der Schlüssel gesetzt ist. Ohne Schlüssel bleibt die Seite bei `'self'`.
- **Kosten:** Deepgram rechnet die gestreamte Tondauer ab. Höchstens `DICTATION_VOICE_MAX_SECONDS` pro Aufnahme (Vorgabe 5 Minuten) und `DICTATION_VOICE_DAILY_MINUTES` pro Tag für die ganze Installation (Vorgabe 60 Minuten) sind die obere Grenze. Jede Token-Ausgabe reserviert die erlaubte Dauer; meldet das Gerät nach dem Ende nicht (Absturz, kein Netz), bleibt die Reservierung stehen. Das Kontingent ist dann früher voll, nie zu spät.
- **Datenschutz:** Jede Verbindung setzt `mip_opt_out=true` (kein Training). Kein Ton wird gespeichert, keine Transkripte im Server-Log. Der fertige Text wird wie jedes Diktat behandelt (nächster Abschnitt). Die Namen der Läden und Tags gehen als Stichwörter mit und stehen damit in den Nutzungsprotokollen bei Deepgram.

#### Auf dem Telefon testen

Das Mikrofon geht nur in einem sicheren Kontext (HTTPS oder `localhost`). Am Computer genügt `http://localhost:5173`; über `http://<LAN-IP>` ist der Knopf gesperrt, mit Hinweis. Das Telefon braucht eine **HTTPS-Adresse**:

**A) Tunnel auf den Dev-Server** (z. B. `cloudflared tunnel --url http://localhost:5173` oder `tailscale serve`; das Werkzeug muss man selbst installieren). Der Tunnel liefert eine Adresse wie `https://abc-def.trycloudflare.com`. Dann:

1. In der `.env` vorübergehend `PUBLIC_BASE_URL=https://abc-def.trycloudflare.com` setzen (genau die Tunnel-Adresse, ohne Schrägstrich am Ende) und das Backend neu starten. Sonst lehnt die Herkunftsprüfung Anmeldung und `POST /capture/dictation/voice/token` mit 403 «Anfrage aus unerwarteter Herkunft abgelehnt.» ab. Ausserhalb von Produktion bleibt `localhost:5173` trotzdem erlaubt.
2. Vite mit dem Tunnel-Host als erlaubtem Host starten, sonst kommt «Blocked request. This host is not allowed»: `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=abc-def.trycloudflare.com pnpm dev` (eingebaute Umgebungsvariable von Vite; nichts Dauerhaftes in der Konfiguration).
3. Auf dem Telefon die Tunnel-Adresse öffnen, anmelden, das Diktat öffnen und auf das Mikrofon tippen.
4. Den Tunnel gleich nach dem Test beenden (Strg+C). Solange er läuft, ist die Dev-Instanz unter der Tunnel-Adresse **aus dem Internet erreichbar**: mit der Dev-Datenbank, den echten Schlüsseln aus der `.env` (Anthropic, Deepgram) und ohne CSP und HSTS. Eine Anmeldung ist zwar nötig, Anmeldeversuche und Verbrauch über die Dev-Instanz wären aber möglich.
5. Danach `PUBLIC_BASE_URL` zurück auf `http://localhost:5173` setzen.

**B) Die ausgerollte Instanz** (HTTPS hinter dem Proxy): `DEEPGRAM_API_KEY` im Stack setzen; die CSP erlaubt `wss://api.deepgram.com` dann von selbst.

Während der Aufnahme nicht sperren und nicht die App wechseln: Das beendet die Aufnahme (mit Meldung, der Text bleibt).

**Tests** erreichen Deepgram nie: Die vitest-Konfigurationen erzwingen `DEEPGRAM_API_KEY=''`, und der Token-Client hat dieselbe Falle wie das Diktat (`backend/src/dictation/voice/deepgram-network-guard.spec.ts`).

### Aufbewahrte Diktate

Damit sich die Erkennung verbessern lässt, speichert der Server jedes übernommene oder verworfene Diktat in der Tabelle `dictation_samples`: ganzer Text, Vorschlag der KI, was daraus wurde, Zeitpunkt. Standardmässig **ein**, je Person abschaltbar (Einstellungen → Erfassen), auch für bestehende Personen ab dem Ausrollen.

- **Frist:** 90 Tage (wählbar 30/90/365). Der stündliche Auftrag `dictation.cleanup` löscht Abgelaufenes; «Behalten» und Messfälle sind ausgenommen. Eine kürzere Frist gilt auch für schon Aufbewahrtes. Mit `JOBS_ENABLED=false` läuft nichts ab.
- **Sicht:** In der App sieht jede Person nur ihre eigenen, auch Verwalter nur ihre. Wer Zugriff auf die Datenbank hat, kann sie lesen.
- **Sicherungen:** Ein `pg_dump` (Abschnitt 8) enthält die Diktate, bis die Sicherung selbst gelöscht ist, auch wenn sie in der App schon weg sind.
- **Protokoll:** nie Inhalt. Auch bei gescheiterten Abfragen auf die Diktat-Tabellen lässt der Datenbank-Logger die Parameter weg.
- **Messfälle holen:** In der Ansicht «Als Messfall markieren», dann «Messfälle herunterladen», und die Datei als `backend/scripts/dictation-eval/dataset.local.json` ablegen (gitignoriert). Hat der Entwicklungsrechner Zugriff auf die Datenbank, geht auch `pnpm --filter @planner/backend run eval:dictation:export`. Es sind echte Diktate: nie einchecken; in `dataset.json` nur von Hand und anonymisiert.

### Ortssuche (OpenStreetMap)

Beim Anlegen eines Orts vor Ort (und beim Bearbeiten der Adresse) kann man suchen: «Coop Uster» tippen, einen Treffer wählen, Name und Adresse sind ausgefüllt (`docs/spec-ortssuche.md`). Der Server fragt beim Tippen `GET https://photon.komoot.io/api/`; nur wenn man ohne Treffer «Genauer suchen» wählt, `https://nominatim.openstreetmap.org/search` (nur Schweiz; die Nominatim-Regeln verbieten Suche beim Tippen). Kein Schlüssel, keine Kosten.

- **Datenschutz:** Es geht nur der getippte Suchtext hinaus, vom Server aus (nicht vom Gerät), mit dem generischen User-Agent `Planner-selfhosted/1.0`. Keine Angaben zur Person oder zum Arbeitsbereich; der Suchtext steht nicht im Server-Log. Beim Ort eines Termins (freier Text wie «bei Anna») und bei Besorgungen im Vervollständigen wird erst nach «Als Ort speichern» bzw. «(vor Ort)» gesucht.
- **Rücksicht auf die freien Dienste:** Ergebnisse 10 Minuten im Speicher, Nominatim höchstens eine Anfrage pro Sekunde und nach 429/403/5xx 10 Minuten Pause (oder so lange, wie `Retry-After` sagt), Antworten höchstens 1 MB, höchstens 60 Aufrufe pro Minute für die ganze Installation, 5 Sekunden Zeitlimit. Darüber gibt es eine leere Liste mit Hinweis.
- **Ausgehende Verbindung:** Der Container braucht HTTPS nach aussen (`photon.komoot.io`, `nominatim.openstreetmap.org`). Ohne kommt «Die Ortssuche ist gerade nicht erreichbar»; man tippt dann wie früher selbst.
- **Abschalten:** `PLACE_SEARCH_ENABLED=false`; die Oberfläche zeigt dann keine Treffer.
- **Tests** erreichen die Dienste nie: Der Client hat dieselbe Falle wie das Diktat (`backend/src/place-search/place-search-client.spec.ts`).

## 4. Reverse Proxy

Die Anwendung erwartet:

- **HTTPS beim Browser.** Cookies sind in Produktion `Secure`, HSTS ist gesetzt. Über reines HTTP ist keine Anmeldung möglich.
- **Den originalen `Host`** und `X-Forwarded-Proto/-For` — die üblichen Vorgaben aller drei Proxys. Die Anwendung glaubt diesen Kopfzeilen nur von privaten Adressen (Docker-Netz, gleicher Host). Die Absender-IP braucht die Bremse gegen Durchprobieren von Passwörtern (siehe Abschnitt 5).
- **Server-Sent Events** unter `/api/v1/stream` für Live-Aktualisierungen. Die Antwort trägt `X-Accel-Buffering: no` und schickt alle 20 Sekunden ein Lebenszeichen; die Standard-Zeitlimits (60 s) genügen also. Puffern darf der Proxy diese Route nicht. WebSockets nutzt die Anwendung nicht.
- **Anfragegrössen:** JSON-Anfragen sind auf 100 KB begrenzt; Datei-Uploads gibt es noch nicht. Die Proxy-Vorgaben passen.

### Die App darf nur über den Proxy erreichbar sein

Sonst spricht man sie am Proxy vorbei ohne TLS an — und vor der Ersteinrichtung könnte jeder über diesen Weg das Besitzerkonto anlegen. **Wichtig:** Docker trägt veröffentlichte Ports selbst in iptables ein (Ketten `DOCKER`/`FORWARD`). Regeln von **ufw oder firewalld greifen dort nicht**; `ufw deny 8080` schützt einen Docker-Port nicht. Deshalb:

- **Proxy als Container** (der Normalfall bei Nginx Proxy Manager und Traefik): `docker-compose.proxy-netz.yml` verwenden. Die App veröffentlicht dann **keinen** Host-Port, sondern hängt zusätzlich im Docker-Netz des Proxys (`PROXY_NETWORK`) und ist dort unter **`http://planner:3000`** erreichbar. Den Netznamen zeigt `docker network ls` bzw. `docker inspect <proxy-container>` (Abschnitt «Networks»), bei NPM aus einem Compose-Stack z. B. `npm_default`.
- **Proxy direkt auf dem Host:** `docker-compose.yml` mit der Vorgabe `PLANNER_HTTP_BIND=127.0.0.1`. Der Port ist dann nur auf dem Server selbst offen; Ziel des Proxys ist `http://127.0.0.1:8080`.
- `PLANNER_HTTP_BIND=0.0.0.0` nur, wenn der Proxy auf einer **anderen** Maschine läuft — und dann den Port in der Kette `DOCKER-USER` auf dessen Adresse beschränken (ufw genügt nicht, siehe oben).

Prüfen: von einem anderen Rechner aus `curl -m 5 http://<server-ip>:8080/api/v1/health` darf **keine** Antwort liefern.

### HAProxy

HAProxy ist der Proxy dieser Installation. Die Variante hängt davon ab, wo er läuft:

- **Auf demselben Server, direkt auf dem Host** (Paket, systemd): `docker-compose.yml`, Ziel `127.0.0.1:8080`.
- **Auf demselben Server als Container:** `docker-compose.proxy-netz.yml`, `PROXY_NETWORK` = Netz des HAProxy-Containers, Ziel `planner:3000`. HAProxy löst Docker-Namen nur mit `resolvers` auf (siehe unten).
- **Auf einer anderen Maschine** (z. B. als Paket auf pfSense oder OPNsense): `docker-compose.yml` mit `PLANNER_HTTP_BIND=0.0.0.0`, Ziel `<server-ip>:8080`, und den Port in `DOCKER-USER` auf die Adresse der Firewall beschränken:

  ```sh
  iptables -I DOCKER-USER -p tcp --dport 3000 ! -s <haproxy-ip> -j DROP
  ```

  (In `DOCKER-USER` gilt der **Container**-Port 3000, nicht der Host-Port 8080, weil Docker vorher umschreibt.) Die Regel überlebt keinen Neustart; dauerhaft z. B. über `iptables-persistent` oder ein systemd-Unit. Die Anwendung glaubt `X-Forwarded-For` nur von privaten Adressen (10/8, 172.16/12, 192.168/16) — eine Firewall im LAN passt.

Ausschnitt `haproxy.cfg` (TLS endet in HAProxy):

```
frontend https
    bind :443 ssl crt /etc/haproxy/certs/ alpn h2,http/1.1
    http-request redirect scheme https unless { ssl_fc }
    use_backend planner if { req.hdr(host) -i planner.example.ch }

backend planner
    option forwardfor
    http-request set-header X-Forwarded-Proto https
    # Lebenszeichen der Live-Aktualisierung (SSE) alle 20 s: das Zeitlimit muss grösser sein.
    timeout server 60s
    option httpchk GET /api/v1/health
    http-check expect status 200
    server planner 127.0.0.1:8080 check
    # Als Container im Proxy-Netz statt dessen:
    # server planner planner:3000 check resolvers docker init-addr libc,none
```

Für den Container-Fall braucht es `resolvers docker` mit `nameserver dns 127.0.0.11:53`. Auf pfSense/OPNsense entspricht das: Backend mit Server `<server-ip>:8080`, Health check «HTTP» auf `/api/v1/health`, bei «Advanced» bzw. «Backend pass thru» `option forwardfor` und `http-request set-header X-Forwarded-Proto https`; Frontend mit SSL-Offloading und dem Zertifikat (ACME-Paket).

`timeout client` im Frontend ebenfalls auf mindestens 60 s, sonst trennt HAProxy die Live-Verbindung des Browsers.

### Nginx Proxy Manager (Container)

Stack mit `docker-compose.proxy-netz.yml`, `PROXY_NETWORK` = Netz des NPM-Containers. In NPM einen Proxy Host anlegen: Scheme `http`, Forward Hostname `planner`, Port `3000`. SSL-Zertifikat anfordern, «Force SSL» und «HTTP/2» an. «Websockets Support» ist nicht nötig, schadet aber nicht. Nginx respektiert `X-Accel-Buffering: no`, weitere Einstellungen braucht SSE nicht.

### Traefik (Container)

Stack mit `docker-compose.proxy-netz.yml`, `PROXY_NETWORK` = Netz von Traefik. Der Stack trägt keine Traefik-Labels; deshalb über den Datei-Provider:

```yaml
http:
  routers:
    planner:
      rule: Host(`planner.example.ch`)
      entryPoints: [websecure]
      tls: { certResolver: letsencrypt }
      service: planner
  services:
    planner:
      loadBalancer:
        servers:
          - url: http://planner:3000
```

### Caddy

Als Container: Variante `proxy-netz`, `reverse_proxy planner:3000`. Direkt auf dem Host: Variante mit Port, `reverse_proxy 127.0.0.1:8080`.

```
planner.example.ch {
    reverse_proxy planner:3000
}
```

Caddy reicht SSE ungepuffert durch.

### Zusätzlicher Schutz am Proxy (optional)

Die Anmeldung bremst sich selbst (Abschnitt 5). Wer am Proxy ohnehin Ratenbegrenzung pflegt (z. B. `limit_req` in einer «Custom Nginx Configuration» bei NPM, Middleware `rateLimit` bei Traefik), kann sie zusätzlich auf `/api/v1/auth/` legen — **nicht** auf `/api/v1/stream`.

## 5. Ersteinrichtung und Anmeldung

1. `https://<PUBLIC_BASE_URL>` öffnen. Beim ersten Aufruf erscheint der Einrichtungsassistent; das erste Konto wird Besitzer.
2. Danach ist die Registrierung geschlossen. Weitere Personen kommen nur über Einladungslinks dazu (kein E-Mail-Versand — Links von Hand weitergeben).

Bis der Assistent abgeschlossen ist, kann **jeder**, der die Adresse kennt, das Besitzerkonto anlegen. Die Einrichtung deshalb direkt nach dem ersten Start erledigen und vorher prüfen, dass die App nur über den Proxy erreichbar ist (Abschnitt 4).

Prüfen, ob alles läuft: `https://<PUBLIC_BASE_URL>/api/v1/health` liefert `{"status":"ok","database":"up","migrations":true}`. Dieselbe Abfrage nutzt der Healthcheck des Containers.

**Bremse gegen Durchprobieren:** Nach 10 fehlgeschlagenen Anmeldungen für dasselbe Konto oder 20 von derselben IP antwortet die Anmeldung für 15 Minuten mit «Zu viele fehlgeschlagene Anmeldungen» (HTTP 429), ohne das Passwort überhaupt zu prüfen. Die Zähler liegen im Speicher; ein Neustart des Containers setzt sie zurück. Wer sich selbst ausgesperrt hat, wartet 15 Minuten oder startet den App-Container neu.

## 6. Updates und Rollback

**Update:** auf `main` pushen. Nach erfolgreichem Workflow steht der neue Tag im Branch `deploy`; Portainer übernimmt ihn beim nächsten Polling (höchstens 5 Minuten). Schlägt eine Prüfung fehl, entsteht kein Image und am Server ändert sich nichts. Folgen mehrere Pushes rasch aufeinander, rollt nur der neueste aus; ältere Läufe bauen ihr Image, schreiben aber nichts in `deploy`.

**Rollback:** den letzten Commit im Branch `deploy` zurücknehmen. Am besten in einem eigenen Arbeitsverzeichnis — ein `git switch deploy` im normalen Arbeitsbaum würde alle Quellen kurz entfernen und einen laufenden `pnpm dev` stören:

```bash
git fetch origin deploy
git worktree add ../planner-deploy origin/deploy
git -C ../planner-deploy revert --no-edit HEAD
git -C ../planner-deploy push origin HEAD:deploy
git worktree remove ../planner-deploy
```

Portainer zieht beim nächsten Polling den vorherigen Tag. Zwei Dinge beachten:

- **Der Rollback gilt nur bis zum nächsten Push auf `main`.** Der schreibt `deploy` wieder neu. Den Fehler deshalb vorher auf `main` zurücknehmen (`git revert`) oder beheben.
- **Migrationen:** Ein Rollback setzt nur den Code zurück, nicht das Schema. Hat das zurückgenommene Release eine Migration mitgebracht, läuft der alte Code gegen das neue Schema. Für Änderungen, die nur Code betreffen, ist das unbedenklich; sonst lieber vorwärts korrigieren.

**Manuell neu ausrollen** (z. B. nach dem Ändern einer Umgebungsvariable): in Portainer im Stack «Pull and redeploy».

## 7. PostgreSQL

- Version 18 als `postgres:18-alpine3.24`, Kollation ICU `de-CH`. Die Kollation wird nur beim allerersten Start auf einem leeren Volume festgelegt.
- **Warum die Alpine-Version fest ist:** Sie bestimmt die ICU-Version (3.24: ICU 78), und ICU bestimmt die Sortierung, nach der die Text-Indizes gebaut sind (z. B. die eindeutigen E-Mail-Adressen). Ein stiller ICU-Wechsel kann solche Indizes unbrauchbar machen. Minor-Updates von PostgreSQL (18.x) kommen trotzdem mit jedem «Re-pull image», weil der Tag `18-alpine3.24` mitwandert.
- **Alpine-Version anheben** (z. B. wenn `3.24` keine Updates mehr bekommt): den Tag in `ops/deploy/docker-compose.yml` ändern, pushen, ausrollen lassen und danach in der Datenbank:

  ```sql
  REINDEX DATABASE planner;
  ALTER DATABASE planner REFRESH COLLATION VERSION;
  ```

  Ein Hinweis «collation version mismatch» im Log des Postgres-Containers heisst: genau diese beiden Befehle sind fällig.

- Erweiterungen (`pgcrypto`, `citext`, `btree_gist`, `unaccent`) und die Suchkonfiguration `german_unaccent` legt die erste Migration an. Die Skripte unter `ops/initdb` braucht nur die Entwicklungsdatenbank; der Stack bindet nichts aus dem Repository ein.
- Die Datenbank hat keinen Host-Port. Zugriff für Wartung: `docker exec -it <stack>-postgres-1 psql -U planner planner` (in Portainer: Container → Console).
- **Major-Upgrade (18 → 19):** Nicht einfach den Tag im Stack erhöhen — PostgreSQL startet mit Daten einer anderen Hauptversion nicht. Weg: Dump mit `pg_dumpall` aus dem alten Container, neues Volume, neue Version starten, Dump einspielen. Das Volume ist bewusst auf `/var/lib/postgresql` (nicht `…/data`) gemountet, damit später auch `pg_upgrade --link` im selben Volume möglich ist.
- **Bewusst akzeptiert:** Die App verbindet sich mit demselben Benutzer `planner`, den das Postgres-Image als Superuser anlegt (die erste Migration braucht ihn für `CREATE EXTENSION`). Eine künftige SQL-Injection hätte damit Vollzugriff auf den Datenbank-Container. Eine eigene Rolle ohne Superuser-Rechte für den Betrieb wäre die spätere Härtung.

## 8. Ohne Backup

Bewusster Entscheid: **Es gibt kein Backup.** Das bedeutet konkret:

- Das Volume `pgdata` ist die einzige Kopie aller Aufgaben, Termine und Einstellungen. Ein Plattendefekt, ein versehentliches «Remove stack» mit Volumes oder ein `docker volume prune` ist ein Totalverlust.
- Beim Entfernen des Stacks in Portainer die Volumes **nicht** mitlöschen.
- Wer es sich anders überlegt, findet den einfachsten Weg in einem regelmässigen `pg_dump` aus dem Postgres-Container auf einen anderen Datenträger.

## 9. Lokal ausprobieren

```bash
docker build -t planner:local .
sh ops/deploy/render.sh planner:local /tmp/planner-stack
# test.env mit den Pflichtwerten anlegen (PUBLIC_BASE_URL=https://planner.test genügt)
docker compose -p planner-verify -f /tmp/planner-stack/docker-compose.yml --env-file test.env up -d
curl http://localhost:8080/api/v1/health
docker compose -p planner-verify -f /tmp/planner-stack/docker-compose.yml down -v
```

Anmelden lässt sich lokal so nicht: die Herkunftsprüfung erwartet `https://planner.test`, der Browser kommt aber von `http://localhost:8080`. Für die Entwicklung gilt weiterhin `pnpm dev`.
