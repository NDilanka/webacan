# WebAcan: a live agent factory map of public websites

WebAcan reads a public website the way an AI agent would, then draws the result as a live isometric factory. Every machine, belt, and number comes from real [Context.dev](https://www.context.dev/) API responses.

## What it shows

- **Factory map.** Each site becomes a small plant: URL sector mines, scrape smelters for sample pages, Markdown refineries, and a brand assembler. Click a machine to see its real endpoint, HTTP status, latency, credits, and request ID.
- **Agent-readiness (AX) report card.** A grade from A to D, scored from five deterministic checks: plain fetches return real HTML (30 points), Markdown share of HTML at the median page (25), Markdown served on `Accept: text/markdown` (15), `/llms.txt` published (15), and JSON-LD or clear headings (15).
- **Presets.** Eight recorded snapshots, with `posthog.com` as the default: `posthog.com`, `linear.app`, `g2.com`, `cursor.com`, `anthropic.com`, `vercel.com`, `context.dev`, and `github.com`. Presets load instantly and cost no credits per visit.
- **Live custom domains.** `/?domain=<domain>` serves a cached build when one exists. Otherwise it runs a live build, which spends Context.dev credits. Partial builds (for example, when some sample pages are blocked) show a banner. The CDN holds them for 5 minutes, and they are not stored.
- **Share kit.** Export a 1600×900 Factory Card PNG, a Versus card that compares two sites, copy the image, copy a share link, or open a prefilled post on X.
- **Unfurls.** `/api/og?domain=<domain>` returns a 1200×630 PNG for link previews. It only reads cached models and never calls Context.dev.
- **Gallery.** `/gallery` lists recent builds with filters for grade, Markdown support, `/llms.txt`, and raw-curl blocking.
- **Touch and keyboard.** Vertical swipes on the map scroll the page, horizontal drags pan the map, and touch targets are at least 44 px on small screens. Arrow keys move between machines, Enter centres the selected machine, and Escape clears it. With reduced motion on, the map starts paused.

## API routes

| Route | Returns |
| --- | --- |
| `GET /api/factory?domain=<domain>` | The factory model as JSON (schema `webacan.factory.v2`). Non-resolving domains return 422. Uppercase domains redirect to lowercase with 308. |
| `GET /api/factory/stream?domain=<domain>` | Server-sent events while a live build runs. |
| `GET /api/og?domain=<domain>` | A 1200×630 PNG link preview from cached data. |
| `GET /api/gallery` | Recent entries: presets first, then live builds. |

## How a live build works

Every factory is built only from real Context.dev responses. Nothing is hardcoded or simulated.

1. **DNS gate.** The domain must resolve to a public address. Localhost, private, and link-local ranges are refused before any external request.
2. **URL sector mines** (`GET /v1/web/urls`). Maps up to 100 site URLs and groups them into top-level path sectors.
3. **Anti-bot smelters** (`POST /v1/web/scrape`). Scrapes the homepage and up to 2 representative sector pages. Legal pages are skipped.
4. **Markdown refineries.** Compares real HTML and Markdown sizes, estimated tokens, and compression ratio.
5. **Brand and JSON assemblers** (`POST /v1/brand/retrieve`). Extracts brand colours (which tint the factory), logo, industries, JSON-LD blocks, and heading counts.

Each Context.dev request times out after 15 seconds.

## Limits and caching

- **Live builds per IP.** 8 per hour. Presets and cached domains are not counted.
- **Credit budget.** Live builds stop when the shared spend reaches `WEBACAN_CREDIT_CAP`, or when the Context.dev balance falls below `WEBACAN_CREDIT_RESERVE`. Both fail with a clear message, and presets keep working.
- **Site probes.** Plain fetches time out after 5 seconds and read at most 2 MB. Redirects are capped at 3.
- **Cache headers.** Complete builds: `public, s-maxage=86400, stale-while-revalidate=86400`. Partial builds: `public, s-maxage=300`, and they are not stored. OG images for cached models: `s-maxage=86400, stale-while-revalidate=604800`. Gallery: `s-maxage=60, stale-while-revalidate=300`.

## Configuration

| Variable | Purpose |
| --- | --- |
| `CONTEXT_DEV_API_KEY` | Context.dev key. Needed for live builds and `npm run build:presets`. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Shared spend ledger, balance, cache, rate windows, and gallery. Without both, state lives in memory on each server instance and resets on restart. |
| `WEBACAN_LIVE_ENABLED` | Set to `false` to pause live builds and serve presets and cache only. |
| `WEBACAN_CREDIT_CAP` | Launch credit budget for live builds. Default 25,000. |
| `WEBACAN_CREDIT_RESERVE` | Stop live builds when the balance falls to this level. Default 20,000. |

Copy `.env.example` to `.env.local` and add your key. Never commit real keys. `.env*` files are git-ignored.

## Local development

```bash
cp .env.example .env.local
# Add CONTEXT_DEV_API_KEY=...
npm install
npm run dev
```

Other commands:

```bash
npm run build          # production build
npm run start          # serve the production build
npm test               # backend, scene router, and OG card tests
npm run build:presets  # refresh the presets from live Context.dev calls (spends credits)
```

`npm run build:presets -- --enrich-only` recomputes preset tags from stored samples and spends no credits.

## Disclosure

API credits provided by Context.dev.
