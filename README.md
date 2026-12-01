# analytics

Tiny, cookieless, self-hosted analytics and error tracking: a Go server with an embedded dashboard, plus a typed client of about 3.5 KB gzipped that works in websites and desktop apps (Electron, Tauri). It also reports uncaught errors and ships a lazy-loaded "Report a problem" dialog with screenshots.
Production instance: **https://pulse.widacki.me**

| | |
|---|---|
| [USAGE.md](USAGE.md) | Add tracking to a site (script tag, React, Solid, Astro, vanilla, TS), the API, and what is collected |
| [DOKPLOY.md](DOKPLOY.md) | Deploy and operate the server on Dokploy behind Cloudflare, plus backups to R2 |

```
client/       TS library ("minalytics") + drop-in <script> build      → pnpm test / pnpm build
              + Storybook playground for the feedback dialog         → pnpm storybook (dev only)
server/       Go server, SQLite, embedded dashboard + a.js           → go test ./...
Dockerfile    builds the server image (about 16 MB, FROM scratch)    → context = repo root
compose.yaml  Dokploy "Compose" deploys; add compose.local.yaml to run locally
```

## Development
```sh
cd client && pnpm i && pnpm test && pnpm build   # build refreshes client/dist + server/public/{a,f}.js; commit them
cd client && pnpm storybook                       # http://localhost:6006: feedback dialog on a hostile page, error capture
cd server && go test ./... && DASHBOARD_PASSWORD=x DB_PATH=./dev.db go run .
DASHBOARD_PASSWORD=x docker compose -f compose.yaml -f compose.local.yaml up --build   # http://localhost:8080
```
CI (`.github/workflows/ci.yml`) runs both test suites and checks that the committed build output is up to date, on PRs and pushes to main. No images are published; Dokploy builds the image on the VPS, and the Dockerfile runs the Go tests so a failing build never ships.
