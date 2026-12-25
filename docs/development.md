# Development and deployment

## Architecture

The frontend uses feature folders under `frontend/src/contexts`:

- `contest-setup` owns contest discovery, configuration, and participant selection.
- `live-standings` owns polling and immutable live projections.
- `replay` owns timeline configuration, scoring, and playback projections.
- `integrations/codeforces` adapts the Codeforces API to app data.

Next.js files in `pages` are route adapters. Context application ports describe external
capabilities, infrastructure adapters implement them, and shared code is limited to contest
timing, participant identity, party naming, and standings reconstruction.

## Codeforces API credentials

From `frontend/`, create `.env.local` from `.env.example` and set `CF_API_KEY` and `CF_API_SECRET` to a
Codeforces API key pair.

You can get an API key from https://codeforces.com/settings/api.

The contest form can import friends for an authorized Codeforces account through
`user.friends` at any contest phase. Codeforces does not provide an anonymous or
arbitrary-handle friends endpoint, so the user must provide an API key and secret
from https://codeforces.com/settings/api. The browser signs the one-time request
directly to Codeforces; credentials are not sent to this app server or stored.

## Development

Set up the project with:

```sh
cd frontend
corepack enable
pnpm install
```

Start the development server with:

```sh
cd frontend
pnpm dev
```

Run domain and browser tests with:

```sh
cd frontend
pnpm test
```

The Playwright suite mocks Codeforces responses, covers desktop and mobile layouts, and verifies
that friend-import credentials are used only for the browser-to-Codeforces request.

## Optional real-Codeforces integration test

A saved public API fixture for [contest 566 — VK Cup 2015 Finals, online mirror](https://codeforces.com/contest/566)
contains `Misha100896`, `fruwajacybyk`, 18 relevant hacks, and 17 submissions (including three
latest `CHALLENGED` verdicts). Regular unit and browser tests use this fixture without network
access. They verify event timing, freeze/reveal, seeking, retry, and the official final scores
of **690** and **150**. Misha100896's 3 successful and 8 unsuccessful hacks contribute **−100**.

To optionally fetch current Codeforces data and compare reconstructed replay scores with the
current official standings (no API credentials required):

```sh
cd frontend
CF_LIVE_INTEGRATION=1 pnpm test:integration:codeforces
```

This test is excluded from `pnpm test`; without `CF_LIVE_INTEGRATION=1` it reports a skip.
It uses public `contest.standings`, `contest.hacks`, and per-handle `contest.status` requests,
paced at least 2.1 seconds apart. Upstream failures fail this opt-in check. It never rewrites
the saved fixture. Fixture provenance is recorded in `frontend/tests/fixtures/codeforces-566-hacks.json`.
To run only the saved-fixture browser cases: `pnpm exec playwright test tests/e2e/hacks.spec.ts`.

For manual testing, open the local replay at
`/contests/566/replay?contestType=normal&handles=Misha100896&handles=fruwajacybyk&autoplay=false`.
Seek to **27:57 → 27:58** for the first −50 adjustment, or **32:20 → 32:21** for a +100 adjustment.
Add `freezeMinutes=152&startTime=180` to try a final-position reveal.

## API behavior and caching

The browser calls the app's `/api/codeforces` backend. That backend uses one bulk
`contest.status` response and filters it locally for the requested handles. Within
each server instance, identical requests are shared and upstream requests
start at least 2.0 seconds apart. Cache hits do not enter that queue.

The limiter is process-local: separate Vercel instances cannot coordinate without a
shared service such as Redis or a database. Cached response bodies are bounded to
100 MiB per instance and use expiry plus LRU eviction, so old contest
responses do not accumulate indefinitely.

The demo replay is served from the versioned, immutable
`frontend/public/demo/1735-v1.json` snapshot and makes no Codeforces API requests.
Run:

```sh
cd frontend
pnpm generate-demo
```

## Live streaming backend

The live standings page can use the Go SSE backend by setting
`NEXT_PUBLIC_LIVE_API_BASE_URL` to its public URL. The backend is in `backend/` and can be
run locally with `cd backend && go run .` or deployed with `docker-compose.live.yml` behind a
named Cloudflare Tunnel. Local runs bind metrics to `127.0.0.1:9090` by default; set
`METRICS_LISTEN_ADDR` explicitly to a private-network address for remote scraping.
Compose sets `:9090` inside the container without publishing the metrics port.

For the Raspberry Pi deployment, copy the root `.env.example` to `.env` and
start the backend behind the Pi’s existing tunnel and reverse proxy:

```sh
cp .env.example .env
docker compose -f docker-compose.live.yml up -d --build live-backend
```

The public route on the Pi reaches the backend at host port 8090. The service
exposes `/healthz` and `/readyz`. For the private hostname, see the
[admin guide](admin.md). If you use the repository’s standalone `cloudflared`
service on a different host, provide its tunnel token and target
`http://live-backend:8080`.

The backend keeps the active contest projection in memory and persists only new or changed
submissions plus activation metadata in SQLite. It deliberately does not rewrite the full
standings response on every poll; this keeps flash-storage writes bounded. Use an SSD for
continuous operation when possible. RAM/tmpfs may be used for transient data, but the
authoritative SQLite database should remain durable because Codeforces can omit older
submissions from later responses.

## Vercel deployment

Configure the existing Vercel project with `frontend` as its Root Directory under
**Settings → Build and Deployment**. Keep framework detection on Next.js and leave the output
directory at the framework default. The install/build commands are read from
`frontend/vercel.json`. Enable the Root Directory's "Skip deployment" option if backend-only
commits should not deploy the frontend.

Keep `NEXT_PUBLIC_LIVE_API_BASE_URL` in the Vercel project's environment variables and point it
at the separately deployed Go service. The Go backend is not part of the Vercel project.

## Usage metrics with Grafana Alloy

Optional production telemetry records page views, completed setups, displayed scoreboards,
countdowns, and basic loading reliability. Lifetime usage totals are persisted in SQLite;
Alloy scrapes a private metrics listener and forwards to your existing Grafana destination.
See [deployment, dashboard import, and metric definitions](../monitoring/README.md).

## Alternative live-v3 engine

Go owns the shared sessions, friend filtering, activation routes, SSE, and telemetry for both sources. Select `STANDINGS_SOURCE=codeforces` (default) for direct polling or `STANDINGS_SOURCE=livev3` for authoritative live-v3 scoring. The selection is fixed at startup.

Run `git submodule update --init vendor/live-v3`, then `docker compose -f docker-compose.live-v3.yml up --build -d`. The optional image contains Go, a JVM, and the standard CDS converter from the pinned fork. Go automatically starts one converter child process per active contest, shared by all viewers, with a private loopback listener. There is no application-specific Kotlin service or Docker-daemon dependency.

For a local deployment, build `:cds-converter:installDist -Plive.dev.embedFrontend=false` in `vendor/live-v3`, then set `LIVE_V3_CONVERTER` to the absolute path of `src/cds-converter/build/install/cds-converter/bin/cds-converter`. `CF_API_BASE_URL`, `CF_MANAGER_MODE`, `CF_API_KEY`, and `CF_API_SECRET` configure ingestion. `JAVA_OPTS` bounds each worker's JVM memory. At most three contests can run concurrently.

Go consumes individual CLICS events and coalesces scoreboard requests. The optional `x_live=true` extension carries native custom fields, judging progress, a feed-instance identifier, and a scoreboard event watermark. The adapter stages replay and publishes only a view reconciled with the matching calculated scoreboard. Duplicate content is ignored, existing IDs can change, explicit deletions remove records, and omitted replay entities remain retained. `include_unofficial=true` exposes supported unofficial calculated rows and engine tie ranks; default CLICS responses keep their standard shape and eligibility.

Go keeps live-v3 standings and retained feed entities in memory. Failed converter workers restart with bounded backoff. The Go session serves the last view as stale while a fresh worker rebuilds, then merges its feed with the retained entities. Restarting Go clears those sessions and views, and the next activation starts a fresh worker. Finished views stay available in memory until retention expires or Go exits. SQLite continues to store direct Codeforces submissions, the direct source's learned ICPC penalty, and lifetime usage metrics.

The direct provider alone supplies the existing missing-row scoring fallback. Live-v3 rows, scores, order, and tie information are authoritative. Browser friend lists are projected from one complete view without recalculating scores.

See [the provider diagram](architecture/live-v3-architecture.html) and [the shared Go application diagram](architecture/go-backend-architecture.html). Run Go tests with `go test -race ./...` from `backend`; set `LIVE_V3_TEST_BINARY` to the converter executable to include the real-converter fixture test. CI also checks the pinned engine APIs, frontend SSE behavior, Compose configuration, and the combined deployment image.

The E2E tests in [`backend/tests/e2e`](../backend/tests/e2e) replay saved snapshots from
real Codeforces contests.

For ICPC missing-row reconstruction, both Go sources learn a wrong-attempt penalty
from consistent official standings evidence and retain it when later evidence is
missing or conflicting. Go persists its learned rule; live-v3 retains it for the
worker lifetime. Defaults without usable evidence remain 10 minutes for public IDs
and 20 for Gym IDs.

## Automatic collection admin

The separate Astro admin supports Off, Selected contests, and All public contests.
See [admin deployment and development](admin.md) for Cloudflare Access setup,
local development, settings, collection behavior, and rollout checks.
