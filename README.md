# WebAcan — Factorio Map of the Live Internet

Point WebAcan at any public website and watch a live isometric factory assemble itself from real [Context.dev](https://www.context.dev/) API responses.

## How it works

Every factory is built strictly from real Context.dev responses (no hardcoded or simulated metrics):

1. **DNS Gate** — Validates the public domain and blocks localhost, private, and link-local IP ranges before making external requests.
2. **URL Sector Mines** (`GET /v1/web/urls`) — Maps up to 100 site URLs and groups them into top-level path sectors.
3. **Anti-Bot Smelters** (`POST /v1/web/scrape`) — Scrapes the homepage and up to 2 representative sector pages.
4. **Markdown Refineries** — Measures real HTML vs. Markdown character counts, estimated tokens, and compression ratio.
5. **Brand & JSON Assemblers** (`POST /v1/brand/retrieve`) — Extracts real brand colors (tinting the factory), logo, industries, JSON-LD blocks, and heading counts.

## Features

- **6 instant presets** baked from real Context.dev calls: `stripe.com`, `linear.app`, `anthropic.com`, `vercel.com`, `context.dev`, `github.com`
- **Live custom domain mode** (`GET /api/factory?domain=…`) with SSRF protection, per-IP rate limiting, in-memory + CDN caching (`s-maxage=3600, stale-while-revalidate=86400`), and a configurable credit cap
- **Interactive 60fps HTML5 Canvas 2D map** with pan, zoom, reset view, pause/play, 1×/2×/4× animation speed, and click-to-inspect real API telemetry (endpoint, HTTP status, latency, credits, request ID)
- **Export Factory Card** — Downloads a 1600×900 PNG telemetry card with share URL and Context.dev attribution
- **Deep links** via `/?domain=<domain>`

## Local development

```bash
cp .env.example .env.local
# Add CONTEXT_DEV_API_KEY=...
npm install
npm run dev
```

To regenerate the 6 baked presets from live Context.dev calls:

```bash
npm run build:presets
```

## Disclosure

API credits provided by Context.dev.
