# @visdenda/agent-watch

Zero-dependency helpers that make a site readable by AI agents:

- **Crawler probe** — record which AI crawlers fetch your pages, with path and response status.
- **Markdown negotiation** (`./markdown`) — answer `Accept: text/markdown` with Markdown while
  browsers keep getting HTML.

- Website: **https://visdenda.com**
- Agent-readiness tools: **https://visdenda.com/tools**
- Wire protocol: [PROTOCOL.md](https://github.com/Visdenda/agent-watch/blob/main/PROTOCOL.md)
- Migrating from 0.2–0.4: [MIGRATION.md](https://github.com/Visdenda/agent-watch/blob/main/MIGRATION.md)
- Adapter matrix (Express, Fastify, Hono, Next 15/16, Workers, Bun, Deno): [examples/agent-watch-adapters](https://github.com/Visdenda/agent-watch/tree/main/examples/agent-watch-adapters)
- Reference self-hosted collector: [examples/agent-watch-self-hosted-collector](https://github.com/Visdenda/agent-watch/tree/main/examples/agent-watch-self-hosted-collector)

```bash
npm install @visdenda/agent-watch
# pnpm add @visdenda/agent-watch
# yarn add @visdenda/agent-watch
# bun add @visdenda/agent-watch
# deno add npm:@visdenda/agent-watch
```

### Entry points

The package has no framework dependency; each subpath is a request shape. Import only the one you
need, so a Worker never pulls in the Node adapter and vice versa:

| Entry                            | Exports                                  | Use when                                                             |
| -------------------------------- | ---------------------------------------- | -------------------------------------------------------------------- |
| `@visdenda/agent-watch`          | `createAgentWatch` + types/tools         | You want one instance and call `watch.probe()` / `watch.wrapFetch()` |
| `@visdenda/agent-watch/workers`  | `wrapFetch`, `checkProbe`, `verifyProbe` | Cloudflare Workers, Bun, Deno, Vercel/Netlify Edge                   |
| `@visdenda/agent-watch/node`     | `nodeMiddleware`                         | Express, Koa, Polka, NestJS, Fastify (`request.raw` + `reply.raw`)   |
| `@visdenda/agent-watch/hono`     | `contextMiddleware`                      | Hono (any `context + next()` signature)                              |
| `@visdenda/agent-watch/next`     | `requestMiddleware`                      | Next.js middleware and other request-only hooks                      |
| `@visdenda/agent-watch/markdown` | `markdownNegotiation`                    | Markdown negotiation                                                 |

Every adapter takes `{ token }` — the `vdc_...` site token, not a site id or domain. The wire
field is still `site`; see [MIGRATION.md](https://github.com/Visdenda/agent-watch/blob/main/MIGRATION.md).

### CLI

The package ships a Node 18+ command, `agent-watch`. It is a separate `bin` entry
(`dist/cli.mjs`) and is not part of any library bundle:

```bash
npx @visdenda/agent-watch init
npx @visdenda/agent-watch detect --json
npx @visdenda/agent-watch check --token vdc_...
npx @visdenda/agent-watch doctor
npx @visdenda/agent-watch ci --url https://preview.example.com/ --token vdc_... --endpoint https://collector.example.com
npx @visdenda/agent-watch mock
npx @visdenda/agent-watch report --days 7 --with-citations
npx @visdenda/agent-watch report --with-referrals
npx @visdenda/agent-watch explain /offline-fallback
```

- `init` detects the framework (Workers, Next, Astro, SvelteKit, Nuxt, React Router, Hono,
  Express, Fastify, Koa, Bun, Deno, Vite), writes only new files or `// agent-watch:start` marker
  blocks, never writes the token to source, and prints the secret step that remains.
  `--endpoint <url>` points the generated wiring at a self-hosted collector, `--verify` runs the
  doctor checks after writing, `--dry-run` shows the plan, `--yes` skips confirmation, `--force`
  overwrites a file without markers, and `--framework` overrides detection.
- `detect [dir] [--json]` is the read-only half of `init`: it shares the same framework detection
  rules and prints the canonical `ProjectProfile` consumed by the console / GitHub repository
  analyzer. No files are written and no network requests are made. `--framework <name>` overrides
  detection like `init`; an invalid directory exits `2` with a single-line error. The bounded scan
  reads `package.json`, config files and common content directories (ignoring `node_modules`,
  `.git`, `dist`, `build` and similar build output) up to fixed file/directory/byte limits. See
  **Project detection (`detect --json`)** below for the output shape.
- `check` verifies a site token (`VISDENDA_TOKEN` by default). `--endpoint <url>` (or
  `VISDENDA_ENDPOINT`) targets a self-hosted collector. Exit codes: `0` valid, `1` invalid or
  unverified site, `2` usage error, `3` collector unreachable; `--json` is machine-readable.
- `doctor` checks the project wiring, the token, the collector and (with `--verify --url <page>`)
  one real delivery. The delivery check sends one GET with `--ua` (default `GPTBot/1.1`), then polls
  the collector's `GET /api/events`; hosted collectors have no read-back, so `--verify` needs a
  self-hosted collector. Exit codes match `check`, with `1` also covering a failed wiring or
  delivery check.
- `ci` is the non-interactive `doctor --verify`: `--url`, `--token` and `--endpoint` are required,
  and the exit code is the CI result. Use it against a preview deployment plus the reference
  collector (or any collector exposing `GET /api/events`).
- `mock` runs an in-memory collector on loopback (`127.0.0.1:4319` by default) for local
  `wrangler dev` / `astro dev` verification; `--once` exits after the first report, and `--explain`
  decodes user-agent names through `@visdenda/ai-crawler-directory` `>= 0.4.0` (optional; the core
  package stays zero-dependency).
- `report` reads the AI traffic summary over the read API. It needs a read API key
  (`VISDENDA_API_KEY` or `--api-key`, issued as `sk_...`) and a site id (`VISDENDA_SITE` or
  `--site`); `--days` accepts `7`, `28` or `30` (default `7`). The Markdown report leads with up to
  three next actions and a compact summary; `--verbose` adds the per-row demand, top-path and
  crawler tables plus the robots-violation list. Output is Markdown by default, one JSON document
  with `--json`.
  `--with-citations` adds the same-window GEO citation join; a GEO read failure is reported as a
  note and never fails the traffic report. `--with-referrals` prints the traffic response's AI
  referral block: `referrer`-observed clicks as the headline, UTM-only clicks separately as a
  self-declared signal, and pre-provenance rows as historical.
- `explain <path>` filters the same read to one URL: crawler hits plus the demand rows that mention
  that path. It takes the same key, site, window and output options, including `--with-citations`;
  a path with no matching demand row is a valid answer and exits `0`.

The site token used by `init`/`check`/`doctor`/`ci`/`mock` is write-only and cannot read reports; see
[Reading the data](#reading-the-data).

Full guide: https://visdenda.com/docs/probe-cli

### Project detection (`detect --json`)

`agent-watch detect [dir] --json` prints one JSON document matching `ProjectProfile` (the same
shape as `projectProfileSchema` in the Visdenda contracts, so the console and the backend GitHub
repository analyzer can consume CLI output directly):

```json
{
  "framework": "next",
  "frameworkVersion": "16.0.0",
  "router": "app-router",
  "entry": "proxy.ts",
  "packageManager": "pnpm",
  "agentWatch": {
    "installed": true,
    "version": "^0.11.0",
    "probePath": "proxy.ts",
    "markdownNegotiation": false
  },
  "markdownNegotiation": false,
  "contentConventions": {
    "contentRoot": "app/blog",
    "routePattern": "/blog/:slug",
    "fileExtensions": [".mdx"],
    "frontmatterFields": ["title", "description", "date", "image"],
    "usesDataArray": false,
    "imagePathPattern": "/images/blog/:filename"
  },
  "confidence": "high",
  "reasons": [
    "pnpm-lock.yaml",
    "dependency next@16.0.0",
    "content root app/blog (1 markdown file)",
    "content extensions .mdx",
    "frontmatter fields title, description, date, image",
    "route pattern /blog/:slug",
    "image path pattern /images/blog/:filename",
    "dependency @visdenda/agent-watch@^0.11.0",
    "probe wiring in proxy.ts"
  ],
  "detectedAt": "2026-12-18T00:00:00.000Z"
}
```

- `framework` is one of `workers`, `next`, `astro`, `sveltekit`, `nuxt`, `react-router`, `hono`,
  `express`, `fastify`, `koa`, `bun`, `deno`, `vite` or `manual`; `frameworkVersion` is the
  declared dependency version (or `null`). `router` is `app-router` / `pages-router` / `file-based`
  / `framework-mode` / `data-mode` / `declarative-mode` when the framework has one, else `null`.
- `entry` is the detected request entry or framework hook file relative to the project root
  (`wrangler` `main`, Next `proxy.ts`/`middleware.ts`, Astro `src/middleware.ts`, SvelteKit
  `src/hooks.server.ts`, React Router `app/root.tsx`, Node `package.json#main` or common
  `src/index.ts`/`src/server.ts` candidates), else `null`.
- `packageManager` is `npm` / `pnpm` / `yarn` / `bun` / `deno` / `unknown`. `unknown` means no
  `packageManager` field or lockfile was found; `init` still falls back to `npm` for its install
  command.
- `agentWatch.installed` is true only when `@visdenda/agent-watch` appears in `package.json`
  `dependencies` or `devDependencies` **and** a probe/Markdown wiring is detected in source
  (a lockfile mention alone does not count, and a dependency with no wiring reports `false` so
  the console generates the wiring PR). `probePath` is the first source file importing the probe,
  `markdownNegotiation` reports `@visdenda/agent-watch/markdown` wiring (also mirrored at the top
  level). `version` is the declared dependency range when present.
- `contentConventions` comes from a bounded, read-only scan of common content roots (`content/`,
  `src/content/`, `posts/`, `blog/`, `app/blog/`, `pages/blog/`, and `data/` peers): Markdown/MDX
  extensions, frontmatter keys, route pattern, image directory pattern and data-array content
  (`export const posts = [...]`, `articles`, …). `usesDataArray` and `fileExtensions` are empty /
  `false` when no matching content is found.
- `confidence` is `high` for a framework dependency/config match, `medium` when `--framework`
  overrides detection, and `low` for `manual` (unknown project). `reasons` lists the deterministic
  evidence (capped at 20 entries), and `detectedAt` is an ISO timestamp. Human output (without
  `--json`) summarizes the same fields.

### Version, protocol and runtime

Package version and protocol version are independent: 0.11.x is package version 0.11 while
speaking protocol `v: 2`, and the collector keeps accepting protocol 1. The wire contract is
[PROTOCOL.md](https://github.com/Visdenda/agent-watch/blob/main/PROTOCOL.md); the API
renames are in [MIGRATION.md](https://github.com/Visdenda/agent-watch/blob/main/MIGRATION.md).

| Package line | Protocol on the wire | Runtimes                                        | Notes                                                                                                                                                                  |
| ------------ | -------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.2.x        | 1                    | Node (`engines >=18`), Workers, Bun, Deno, edge | `initVisdenda({ site })`; five-field payload                                                                                                                           |
| 0.3.x        | 1                    | same                                            | `wrapFetch` becomes the primary name; `wrapWorkerFetch` is a deprecated alias                                                                                          |
| 0.4.x        | 2 field set, no `v`  | same                                            | Adds `ref/utm/neg/dur/country/colo` and `x-agent-watch`                                                                                                                |
| 0.5.x        | 2 (`v: 2`)           | same                                            | `createAgentWatch({ token })`, request-shape entries; 0.5.4 adds `host`/`webBotAuth`                                                                                   |
| 0.6.x        | 2 (`v: 2`)           | same                                            | `wrapFetch` token resolver + fail-open, `checkProbe`/`verifyProbe`, `excludePrefixes`/`sample`, `dryRun`, `privacy: "ai-only"`, `FetchHandler<Env, Ctx>`               |
| 0.7.x        | 2 (`v: 2`)           | same                                            | Adds the `agent-watch` CLI (`init`/`check`/`mock`); library API and wire format unchanged                                                                              |
| 0.8.x        | 2 (`v: 2`)           | same                                            | Adds `report`/`explain` reads (read API key + site id), `init --endpoint`/`check --endpoint`, `mock --explain`; reference self-hosted collector                        |
| 0.9.x        | 2 (`v: 2`)           | same                                            | Adds `doctor`/`ci`, `init --verify`, `report --with-citations`/`--with-referrals`; probe `method` is an add-only optional field                                        |
| 0.10.x       | 2 (`v: 2`)           | same                                            | Adds read-only `detect` CLI command returning the canonical `ProjectProfile` (shared `init` detector); wire format unchanged                                           |
| 0.11.x       | 2 (`v: 2`)           | same                                            | Dynamic route params normalized to `:slug`; `agentWatch.installed` requires actual wiring (package-only reports false); wiring dependency range tracks package version |

A payload without `v` is not downgraded: the protocol is the field set, and every field 0.4.x added
is optional, so a collector that keys on `v` and one that keys on fields both accept 0.4.x.
`engines.node` is `>=18` in the published manifest of every line above; the package does not enforce
a newer floor at install time.

`AGENT_WATCH_MIN_VERSION` is a **server-side** constant (`0.4.0` today), not a package field. The
hosted collector stores the last `x-agent-watch` value it saw each day, and the Traffic install
panel flags a site whose reported version is older than that floor. 0.4.0 is the first release
that sends protocol-2 fields and the version header; 0.5.0 adds the advisory `v: 2` field.
A 0.2-era payload is still accepted.

## Crawler probe

AI crawlers do not run JavaScript, so page tags never see them. The probe runs on the server,
where the request actually arrives. Send one `POST /v1/probe` per request, fire-and-forget:
network failures, timeouts and non-2xx responses are swallowed — the probe never breaks a page.

Get the site token from **Signals → Traffic**. Treat it as a **write-only ingest
credential**, not a read key:

- Anyone holding it can add hits for this site, consume the daily probe cap and pollute the
  console. They cannot read your account, sites or analytics; `POST /v1/probe/check` only answers
  whether the token is valid.
- Keep it out of source anyway. In a Worker, use `wrangler secret put VISDENDA_TOKEN` (local:
  `.dev.vars`) and read it with a `token: (env: Env) => env.VISDENDA_TOKEN` resolver. In Node,
  use your platform's secret manager or environment variables.
- **Revoke** stops writes immediately. **Rotate** issues a new token and keeps the old one valid
  for 30 days (`grace_until`) so prerendered pages and already-deployed snippets keep reporting
  while you redeploy; after the grace the old token stops working. The console shows the active
  token and its prefix.

A domain in the payload would not work: anyone could post hits for any site, and there would be
no way to revoke a sender. A per-site token is the smallest thing that answers _which site these
hits belong to_, is write-only, and can be rotated. The probe token is the site's only ingest
credential: one rotation (or revoke) stops every sender using it.

The probe endpoint cannot check Origin (server-side callers do not send one), so the real limit
is the daily cap: 2,000 probe events and 500 distinct paths on the free plan, 20,000 and 5,000 on
paid. Caps are visible: the dashboard states when a window is a lower bound and how many path
hits went to the overflow bucket. Forged reports can only pollute your own dashboard.

### How crawler identity is verified

A user agent is a claim, not proof. The collector verifies every hit server-side against the
vendor's own published data:

- **Published IP ranges.** OpenAI, Anthropic, Perplexity, Google, Bing, DuckDuckGo and others
  publish JSON range lists. A hit inside the range is `verified`; a hit outside is `unverified`
  only when the vendor's complete list loaded (any failed file downgrades the conclusion to
  `not-checked`).
- **Reverse DNS, forward-confirmed.** For Google, Bing, Apple, Meta and DuckDuckGo the PTR name
  must end in the vendor suffix **and** resolve back to the same IP. A PTR that does not resolve
  back is `unverified`; DNS/network failures are `not-checked`, never `unverified`.
- **Worst verdict wins for the day.** One unverified hit stops that agent being reported as
  verified for the rest of the day. The console shows `verified`, `unverified` and `not-checked`
  as separate states.

The package sends the IP and the user agent; all matching happens on the server, so new crawlers
and new ranges do not need a client upgrade.

### Privacy: what a report contains

A report is one JSON `POST` to `endpoint` (default `https://visdenda.com`). The package has no
telemetry of its own: it sends the fields below, for the request being reported, and nothing else.

**Sent**

- `site` — the `vdc_...` site token.
- `ua` — the `User-Agent`, truncated to 512 characters.
- `path` — the request pathname. The fetch, Node, Hono and Next adapters strip the query string;
  a manual `watch.probe({ path })` sends the string you pass (trimmed and capped at 512 characters).
- `status` — the response status, when the adapter knows it.
- `method` — the HTTP request method (`GET`, `HEAD`, `POST`, …), when the adapter can see the
  request. It is optional and add-only; old collectors ignore it.
- `ip` — the first-hop client IP while `sendIp` is true (the default). `cf-connecting-ip` is
  always trusted; `x-forwarded-for`, `x-real-ip`, `true-client-ip` and `fly-client-ip` are read
  only with `trustProxy: true`.
- `ref` — the raw `Referer` header, up to 1,024 characters, when present.
- `utm` — the normalized `utm_source` value, only when there is no `Referer`.
- `neg`, `dur`, `country`, `colo` — negotiated format, handler time, country code, edge node code.
- `host` and `webBotAuth` — only when the incoming request carries a complete Web Bot Auth set
  (`Signature-Agent` plus the other two headers, all within the limits), or an adapter passes them
  explicitly: the request authority plus the three RFC 9421 signature headers.
- Header `x-agent-watch: <package version>` on every report, and `v: 2` in the JSON body.

**Not sent**

- cookies or any session/auth header, `Authorization`, API keys;
- request or response bodies, page HTML/Markdown, form fields;
- the reported request's query string (only `utm_source` is read from it, and only when there is no
  `Referer`). A `Referer`, when the browser sends one, travels in full — that is another site's URL,
  so it can carry that site's query parameters;
- any header not in the list above (`Accept-Language`, `Cookie`, `X-Forwarded-*` unless
  `trustProxy`, and so on);
- browser storage, user ids or client-side fingerprints. The probe is server-side and ships no
  browser beacon.

`watch.check()` is a separate call and sends only `{ site }`.

**Where it goes.** The report goes to `endpoint` and nowhere else. Point it at your own collector
and you decide retention and access. The default is Visdenda's hosted collector, which shows the
data in your account's Traffic view and does not forward the event payload to third parties.
Verifying crawler identity does perform outbound lookups — DNS over HTTPS for PTR answers and
vendor-published IP-range files — and the hosted collector does not store the raw IP.

The token is a write-only ingest credential, not a read credential: anyone who has it can add
hits to your dashboard and consume your cap, but cannot read your data. Do not publish it; keep
it in a secret store. Revoke or rotate it to stop writes.

### Self-hosting the collector

`endpoint` is the collector origin; it defaults to `https://visdenda.com`. Point it at your own
collector and the payloads never leave your infrastructure:

```ts
const watch = createAgentWatch({
  token: "vdc_your_token",
  endpoint: "https://collector.example.com",
});
```

The SDK appends `/v1/probe`, `/v1/probe/batch` and `/v1/probe/check` to that origin, so pass the
collector root, not a full probe path. The CLI uses the same switch: `init --endpoint <url>` writes
the origin into the generated wiring instead of the default, and `check --endpoint <url>` (or
`VISDENDA_ENDPOINT`) verifies a token against that collector.

A reference collector lives in
[`examples/agent-watch-self-hosted-collector`](https://github.com/Visdenda/agent-watch/tree/main/examples/agent-watch-self-hosted-collector).
It is Node 18+, accepts the three `POST /v1/probe*` paths from
[PROTOCOL.md](https://github.com/Visdenda/agent-watch/blob/main/PROTOCOL.md), appends each accepted
event as one JSON line (JSONL), and serves an HTML detail table for browsing. It is a development
reference, not production verification: it does no IP-range, reverse-DNS or Web Bot Auth checks, so
a matching user agent is a claim. `@visdenda/ai-crawler-directory` supplies the agent names and
falls back to the raw UA when it is not installed.

The reference collector also exposes `GET /api/events` (normalized JSON rows). `doctor --verify
--url <preview>` and `ci` use it: they send one GET with a known user agent, then poll that endpoint
until the event appears. The hosted collector deliberately has no read-back, so there `check` can
prove the token but delivery cannot be observed from the CLI.

The minimal read model keeps one record per event with `site`, `ua`, `path`, `status`, `ip`, `ref`,
`neg` and `receivedAt`, then aggregates by day, agent, path and status. The reference collector
stores a normalized subset (`receivedAt`, `day`, `site`, `ua`, `agent`, `category`, `path`, `status`,
`neg`) and derives that grouping in memory. The collector still decides what to do with `site`; the
token is the wire identity, not an authentication scheme you inherit.

The hosted collector adds what makes an event trustworthy and long-lived:

- **Identity verification** — vendor-published IP ranges, forward-confirmed reverse DNS and Web Bot
  Auth signatures, so `verified` / `unverified` / `not-checked` are decided server-side and new
  crawlers and ranges need no client upgrade.
- **Retention, budgets and rotation** — the daily event/path caps, 30-day rotation grace and storage
  you do not run.
- **Alerts and cross-source joins** — crawler alerts and joins with Search Console, GA4, competitor
  pages and audits in the same console. A self-hosted collector stores probe events only.

If the collector shares an origin with the app, the probe's built-in `/v1/probe*` exclusion keeps it
from reporting its own ingest requests. A collector mounted under a different prefix still has to be
excluded in the caller with `excludePrefixes`.

### Reading the data

The site token (`vdc_...`) is **write-only**. It can add hits for one site, consume that site's cap
and be revoked or rotated, but it cannot read anything back; `POST /v1/probe/check` only answers
whether the token is valid. Reading the AI traffic summary needs two other values:

- a **read API key** — create one under **Settings → Agents → Access → Tokens → Create token**
  with a read-only scope; the key is issued as `sk_...`, and `report`/`explain` take it from
  `VISDENDA_API_KEY` or `--api-key`;
- a **site id** — `VISDENDA_SITE` or `--site`, the id segment in
  `/v1/seo/me/sites/:id/traffic`, not the domain.

```bash
VISDENDA_API_KEY=sk_... VISDENDA_SITE=... npx @visdenda/agent-watch report --days 7
npx @visdenda/agent-watch explain /offline-fallback
```

`report` reads the hosted AI traffic summary over the hosted read API: AI answer requests, demand
signals (with GSC impressions and clicks when cached), crawler hits by agent, and robots violations.
`--days` accepts `7`, `28` or `30` (default `7`); output is Markdown by default and one JSON document
with `--json`.
The Markdown report leads with `## Next actions`: up to three lines that name the path, the count and
the evidence (`Fix /pricing — 12 requests failed with a server error`), followed by the answer,
demand and crawler hit counts. When the response carries no actions the report says
`No action needed in this window.`; against a backend that predates the block it says
`Next actions unavailable (older backend).` and still prints the rest of the report. The per-row
demand, top-path and crawler tables plus the robots-violation list are opt-in with `--verbose`,
which also keeps the endpoint and site diagnostic lines on stderr. `--json` adds `summary` and
`nextActions` at the top level and keeps every existing key; an older backend yields `summary: null`
and `nextActions: []`.
`explain <path>` applies the same read to one URL and filters the demand signals to that path; no
matching row is a valid answer (exit `0`), not an error. `--endpoint` (or `VISDENDA_ENDPOINT`) moves
both commands to another read API.

`--with-citations` adds a same-window GEO citation join to either command: with `--verbose` the
top-paths table gains a `Citations` column, demand rows show `cited N`, and `explain` says whether
the path was cited or is simply outside the top cited pages. The join is fail-soft — a missing key
scope, a 404 or a network error becomes a note and the traffic report still succeeds. Citation counts
are sampled answers, not rankings or a visibility score.

`--with-referrals` prints the same-window AI referral block. The headline is `referrer`-observed:
requests whose `Referer` host is a known AI host. Clicks that only carry `utm_source` are shown as
**claimed** — a self-declared signal, not verified attribution. Rows written before the backend
started recording the evidence level are reported separately as pre-provenance and never added to
the headline. The flag needs no extra request; the block is already in the traffic response.

The SDK and CLI ship no read client for a self-hosted store: the reference collector writes JSONL
and an HTML table, and a self-hosted deployment has to expose its own read endpoint before
`report`/`explain` can point at it. Neither read path is part of the probe wire contract.

### The crawler list is data, not part of this package

The agents the collector recognizes are published separately as
[`@visdenda/ai-crawler-directory`](https://www.npmjs.com/package/@visdenda/ai-crawler-directory)
([browsable](https://visdenda.com/crawlers), [JSON](https://visdenda.com/crawlers.json),
[CSV](https://visdenda.com/crawlers.csv), CC BY 4.0). It is a separate package on purpose: this
SDK stays zero-dependency, the list can change without an SDK release, and the dataset is citable
on its own. The probe does not need it installed — matching runs server-side.

### Four request shapes, not one adapter per framework

Every backend in the JS ecosystem hands you one of three things: a fetch handler, a Node
`(req, res, next)` pair, or its own middleware hook. One helper covers each, so there is no
`-fastify`, `-koa` or `-nuxt` package to keep in sync.

Names are runtime shapes, not frameworks: the package has no framework or brand dependency, and
non-JS backends use the HTTP contract directly.

| You get                                        | Where                                                                             | Import path | Helper                                  |
| ---------------------------------------------- | --------------------------------------------------------------------------------- | ----------- | --------------------------------------- |
| A fetch handler (`request` in, `Response` out) | Cloudflare Workers, Bun, Deno, Vercel/Netlify functions, Next route handlers      | `/workers`  | `wrapFetch`                             |
| A Node request/response pair                   | Express, Koa, Polka, NestJS (default platform), Fastify via `req.raw`/`reply.raw` | `/node`     | `nodeMiddleware`                        |
| A context + `next()` middleware                | Hono                                                                              | `/hono`     | `contextMiddleware`                     |
| A request-only hook                            | Next.js middleware, Nuxt/Nitro, TanStack Start                                    | `/next`     | `requestMiddleware`, or a 6-line recipe |

A framework hook is a recipe rather than a package: Astro's `defineMiddleware`, SvelteKit's
`handle`, SolidStart's `createMiddleware`, React Router 7's `middleware` and Fresh's `ctx.next()`
resolve a `Response`, so the status comes for free. Qwik City's `onRequest` returns nothing but
exposes `status()`, and Elysia's `onAfterResponse` exposes `set.status`. Nuxt's
`defineEventHandler` and TanStack Start's request middleware only see the request, so they report
without a status (same class as Next middleware). A recipe stays shorter than the adapter would be
— which is the whole test for whether one gets written.

Anything else — Go, Rust, PHP, Python, Ruby, Java, a home-grown HTTP layer — speaks the protocol
directly; see **Any other stack** below.

UI-only libraries are not a request shape: Preact, Alpine.js and htmx run in the browser, so the
probe goes on the server that renders their HTML — Fresh for Preact SSR, Express/Rails/Django/PHP
for an htmx or Alpine page. Svelte 5 components are the same story; SvelteKit supplies the hook. A
fully static site has no server hook at all: crawler hits need an edge observer (a pass-through
Worker on every route).

### Status and demand signals

Demand signals come from requests for pages the site does not serve, so the response status is what
separates them from ordinary crawler traffic. The fetch (`wrapFetch`), Hono (`contextMiddleware`) and
Node (`nodeMiddleware`) adapters report after the response exists, so they carry the real `status`
and feed demand signals directly.

Request-only middleware cannot. Next.js middleware, Nuxt's `defineEventHandler` in
`server/middleware/` and TanStack Start's request middleware run before a response exists, so those
hits report without a status and count as crawler traffic, not as demand. To keep demand signals on
Next, wrap the route handler (or your `app.fetch`) with `wrapFetch` from `/workers` instead of
relying on middleware, or report again from the route handler once the status is known
(`watch.probe({ ua, path, status })`). The same rule applies to any hook that only sees the request:
the route handler, the Worker entry or an after-response hook is the place that knows how the
request ended.

### Edge observer for cached and edge-served hits

A pass-through Worker runs before the zone cache, so it sees a request even when the cache or the
asset server answers it and the origin never does:

```ts
import { wrapFetch } from "@visdenda/agent-watch/workers";

export default {
  fetch: wrapFetch({ token: (env: { VISDENDA_TOKEN: string }) => env.VISDENDA_TOKEN }, (request) =>
    fetch(request),
  ),
};
```

That snippet is for a site whose app runs on an origin. If your app already runs on Workers, wrap
its existing handler with `wrapFetch` instead of adding a second Worker: on the same zone a Worker
route cannot be the target of `fetch()`, so a separate observer would reach the DNS origin rather
than your app Worker (a front Worker can reach an app Worker published on a Custom Domain).

- If static assets are served before the Worker, set `assets.run_worker_first` (or list the paths)
  so the observer sees them. Workers Caching answers bypass the wrapper entirely.
- Run one lane per site — the origin probe or the edge observer, not both. The console has no
  cross-lane dedupe, so running both doubles hits.
- Cloudflare WAF and rate-limiting rules terminate a request before any Worker runs. Those
  requests never reach the observer and are not counted; a blocked row only means your app
  returned 401/403/429/451. To see blocked agents, make the decision inside the Worker after the
  observer and return 403 yourself; Cloudflare-level blocks stay invisible.
- A pass-through Worker adds a same-zone subrequest, which rate-limiting rules may count
  separately; exclude it with `cf.worker.upstream_zone` or wrap the existing Worker.
- **Wrap only `fetch`.** Keep `queue()`, `scheduled()`, `alarm()` and Durable Object methods as
  top-level exports; `wrapFetch` returns a fetch handler type and spreading it over platform hooks
  rewrites their signatures.

### Bundle impact

The package has no runtime dependencies. `@visdenda/agent-watch/workers` plus its shared
`dist/probe.mjs` chunk is **~4 KB gzip** in 0.7.0 (gzip -9; your bundler may tree-shake a little).
The browser bundle gets **0 bytes** — there is no client probe and no token client-side. The
Markdown entry is separate and only paid for when imported. The CLI is a separate bin-only
`dist/cli.mjs` entry and never enters a library or client bundle.

### Probe v2 options

The defaults need no configuration. These options change what the probe can see — or how a
failure surfaces:

- `trustProxy: true` — only when the site really sits behind a reverse proxy. By default
  `cf-connecting-ip` is trusted and the proxy chain is ignored, because any client can send those
  headers and spoof the client IP. With it on, the probe falls back from `x-forwarded-for` to
  `x-real-ip` (nginx), `true-client-ip` and `fly-client-ip`.
- `batch: { maxEvents: 20, flushMs: 5000 }` — off by default. A buffer is lost when the isolate is
  recycled, so batching is a cost optimisation, not correctness. Under Workers the SDK keeps the
  invocation alive through `waitUntil` when one is available; in a long-running Node process the
  timer is reliable. Values are clamped to the server contract (`maxEvents` ≤ 50, `flushMs` ≤
  10 s) and a flush is split into ≤ 32 KB batches, so a long referrer can never turn the whole
  batch into a single rejected request.
- `country` / `colo` — fallbacks for runtimes without a platform header. Country is read from
  `cf-ipcountry`, `x-vercel-ip-country` or Netlify's `x-nf-geo`; `colo` comes from `cf-ray`.
  `colo` is the edge node, not the visitor's country.
- `skipBrowserNavigations: false` — report human navigations too. Document navigations
  (`sec-fetch-mode: navigate` + `sec-fetch-dest: document` + an HTML `accept`) are skipped by
  default on every engine — Firefox and Safari do not send Chromium client hints — while clicks
  from AI answers are reported when the referrer is a known AI host (`chatgpt.com`,
  `perplexity.ai`, `claude.ai`, …).
- `sendIp: false` — stop reporting the client IP. It is on by default because crawler origin verification needs it.
- `excludePrefixes: ["/api", "/v1", "/mcp", "/health"]` — never report those paths. Matching is
  by path segment: `/api` covers `/api` and `/api/x`, not `/apiary`. The built-in `/v1/probe*`
  self-loop exclusion still applies.
- `sample: 0.1` or `sample: { human: 0.1, bot: 1 }` — keep a fraction of events. 0–1, default 1.
  `human` is a browser document navigation; `bot` is everything else. The package does not match
  user agents (matching is server-side), so `bot` means "not a navigation", not "verified crawler".
  `human` only applies when navigations are not skipped; AI-referred navigations are kept and
  sampled as human. Sampling changes delivery volume, not a single event's fields.
- `privacy: "ai-only"` — preset for privacy review: `sendIp: false` plus the default skip of human
  navigations, leaving crawlers and AI referrals. An explicit `sendIp` / `skipBrowserNavigations`
  wins over the preset.
- `dryRun: true` — `console.info` the exact URL and JSON body instead of sending it. Useful in
  `wrangler dev` and Astro dev, where the Worker entry is not executed. The log includes the same
  fields as a report (`ip`/`ref` when enabled), so keep it out of production. `check()` still
  performs its explicit self-check.
- `onError` / `debug: true` — failures are silent by default. `onError({ path, status?, error?,
  events? })` receives non-2xx responses and network/timeout errors; `debug: true` warns once and
  points at `checkProbe(token)` / `watch.check()`. `onError` wins when both are set, and a throwing callback is ignored.

A full defaults table is in the [installation guide](https://visdenda.com/docs/npm#npm-probe-v2).

`POST /v1/probe` and `/v1/probe/batch` answer `204` with no body. `POST /v1/probe/check` answers
`200` with the normal success envelope:

```json
{ "code": "OK", "message": "Success", "data": { "valid": true } }
```

An invalid/revoked token or an unverified site answers `404`. With the one-step wrapper, import
`checkProbe` / `verifyProbe` from the same `/workers` entry — no instance needed:

```ts
import { checkProbe } from "@visdenda/agent-watch/workers";

const result = await checkProbe(env.VISDENDA_TOKEN);
// { valid: true } | { valid: false, reason: "invalid" | "unreachable" }
```

Every report carries `v: 2` (the protocol version, not the package version), `ref` (referrer URL,
host only is stored), `utm` (fallback), `neg` (html/markdown), `dur` (handler time), `country`,
`colo` and the `x-agent-watch` version header. A payload without `v` is accepted as protocol 1.
Machine files (`/robots.txt`, `/llms.txt`, sitemaps, `.md`) are counted separately from page
crawls. `/v1/probe/batch` accepts 1–50 events (≤ 32 KB).

#### Fetch API

For Cloudflare Workers the token is a runtime binding, not a module constant. Read it with a
resolver; the wrapper caches one instance per resolved token, so secret rotation needs no extra
code:

```bash
wrangler secret put VISDENDA_TOKEN
# local: add VISDENDA_TOKEN=... to .dev.vars; never commit .dev.vars
```

```ts
import { wrapFetch } from "@visdenda/agent-watch/workers";

interface Env {
  VISDENDA_TOKEN: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

// If your Worker is a Hono app, use app.fetch here or call it from this handler.
const app = {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => env.ASSETS.fetch(request),
};

export default {
  fetch: wrapFetch(
    { token: (env: Env) => env.VISDENDA_TOKEN, tokenName: "VISDENDA_TOKEN" },
    (request, env: Env, ctx: ExecutionContext) => app.fetch(request, env, ctx),
  ),
  // Keep queue(), scheduled() and alarm() outside the wrapper: wrap only fetch.
} satisfies ExportedHandler<Env>;
```

A missing binding is **fail-open** in the one-step `/workers` wrapper: it logs one warning and
calls your handler unwrapped, so a forgotten secret cannot 500 the whole Worker. Pass
`onMissingToken: "throw"` when you would rather fail the deployment than run blind. The manual
`createAgentWatch({ token })` still throws at init, because there is no page to fail open.

Bun, Deno and edge runtimes with a literal token use the short form:

```ts
import { wrapFetch } from "@visdenda/agent-watch/workers";

export default {
  fetch: wrapFetch({ token: "vdc_your_token" }, (request) => fetch(request)),
};
```

Response-aware: the real status is reported after the handler returns. When the third argument
carries `waitUntil` (Workers, Next Edge), the POST rides it so it never delays the response or
gets cut off when the instance ends; without it (Bun, Deno) the probe is a plain fire-and-forget
request.

**Hono** runs on every one of those runtimes but has its own middleware signature:

```ts
import { Hono } from "hono";
import { contextMiddleware } from "@visdenda/agent-watch/hono";

const app = new Hono();
app.use("*", contextMiddleware({ token: "vdc_your_token" }));
```

It reports after `await next()` with the real status, and reuses `executionCtx.waitUntil` when the
runtime provides one. On Workers, wrap `app.fetch` with the `/workers` resolver above instead of
creating this middleware at module scope: the token is a request-time binding.

#### Node `(req, res, next)`

```ts
import express from "express";
import { nodeMiddleware } from "@visdenda/agent-watch/node";

const app = express();
app.use(nodeMiddleware({ token: "vdc_your_token" }));
```

Response-aware: reports on the response's `finish` event, so a 500 is not recorded as a 200.
The same middleware covers Koa (through `koa-connect`) and NestJS on its default Express platform
(`app.use(...)` on the underlying instance).

**Fastify** has its own lifecycle, but `request.raw` / `reply.raw` are plain Node objects, so one
hook is enough. Two caveats, both measured: pass **both** `.raw` objects (the Fastify request itself
has no `.on("finish")`), and do not report synchronously inside the hook — at `onRequest` the status
is still the default 200. `nodeMiddleware` reports on the response `finish` event, which is what
makes the probe carry the real 404/500:

```ts
import { nodeMiddleware } from "@visdenda/agent-watch/node";

const probe = nodeMiddleware({ token: "vdc_your_token" });
fastify.addHook("onRequest", (request, reply, done) => {
  probe(request.raw, reply.raw, done);
});
```

#### Framework hooks (Astro, SvelteKit, SolidStart, React Router, Qwik, Fresh, Elysia)

Astro and SvelteKit run your code in their own hook, and both hand you a `Response`, so the real
status is yours:

```ts
// Astro — src/middleware.ts
import { defineMiddleware } from "astro:middleware";
import { createAgentWatch } from "@visdenda/agent-watch";

const watch = createAgentWatch({ token: "vdc_your_token" });

export const onRequest = defineMiddleware(async (context, next) => {
  const response = await next();
  watch.probe({
    ua: context.request.headers.get("user-agent"),
    path: new URL(context.request.url).pathname,
    status: response.status,
    ip: context.clientAddress,
  });
  return response;
});
```

On Astro for Cloudflare with your own Worker entry (`wrangler.jsonc` `main`), wrap that entry
with `wrapFetch` (the Workers shape above) instead of adding middleware: the entry sees routes
handled before Astro and cached HTML, and wiring both counts every hit twice. `init` detects this
and plans the Workers lane.

```ts
// SvelteKit — src/hooks.server.ts
import { createAgentWatch } from "@visdenda/agent-watch";

const watch = createAgentWatch({ token: "vdc_your_token" });

export const handle = async ({ event, resolve }) => {
  const response = await resolve(event);
  watch.probe({
    ua: event.request.headers.get("user-agent"),
    path: event.url.pathname,
    status: response.status,
    ip: event.getClientAddress(),
  });
  return response;
};
```

Nuxt is the exception: `defineEventHandler` in `server/middleware/` sees the request but not the
response, so report without `status` — same class as Next middleware below. SolidStart's
`createMiddleware` takes H3 middleware and does await a `Response`, so it behaves like Astro.

The same pattern covers the rest of the hook ecosystem, with the status read from whatever the hook
exposes: React Router 7's `middleware` in the root route (`next()` returns a `Response`, 7.9+
behind `future.v8_middleware`), Fresh's `ctx.next()` (also a `Response`), Qwik City's
`src/routes/plugin.ts` (`status()` after `next()`), and Elysia's `onAfterResponse` (`set.status`).
The full recipes, including TanStack Start and every framework named here, live in the
[installation guide](https://visdenda.com/docs/npm#npm-hook).

#### Next.js middleware

```ts
// middleware.ts
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { requestMiddleware } from "@visdenda/agent-watch/next";

const probe = requestMiddleware({ token: "vdc_your_token" });

export function middleware(request: NextRequest, event: NextFetchEvent) {
  // 第二个参数可选：申请把上报挂到 event.waitUntil，响应返回后不会被截断。
  probe(request, (task) => event.waitUntil(task));
  return NextResponse.next();
}
```

Request-only: the response does not exist yet, so these hits show `no-status-source`. Middleware
on Vercel, Netlify or a self-hosted Node server is still server-side.

#### Any other stack

The protocol is HTTP + JSON; no SDK is needed.

```bash
curl -X POST https://visdenda.com/v1/probe \
  -H 'content-type: application/json' \
  -d '{"site":"vdc_your_token","ua":"GPTBot/1.2","path":"/pricing","status":200,"ip":"203.0.113.7"}'
```

`status` and `ip` are optional. Only known crawler user agents are stored; everything else is
dropped server-side.

PHP has no SDK — the endpoint is the integration. This runs after the response, so the visitor
never waits for the report:

```php
<?php
// PHP-FPM, Laravel, Symfony, WordPress: one fire-and-forget POST per request.
$watch = static function (?int $status): void {
    $payload = [
        'site' => 'vdc_your_token',
        'ua'   => $_SERVER['HTTP_USER_AGENT'] ?? '',
        'path' => parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/',
    ];
    if ($status !== null) $payload['status'] = $status;
    if (!empty($_SERVER['HTTP_REFERER'])) $payload['ref'] = $_SERVER['HTTP_REFERER'];
    if (!empty($_SERVER['REMOTE_ADDR'])) $payload['ip'] = $_SERVER['REMOTE_ADDR'];

    $context = stream_context_create(['http' => [
        'method'        => 'POST',
        'header'        => "content-type: application/json\r\n",
        'content'       => json_encode($payload),
        'timeout'       => 1,
        'ignore_errors' => true,
    ]]);
    @file_get_contents('https://visdenda.com/v1/probe', false, $context);
};

// PHP-FPM: finish the response first, then report.
register_shutdown_function(static function () use ($watch): void {
    if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
    $watch(http_response_code() ?: 200);
});
```

Behind a CDN, `REMOTE_ADDR` is the CDN edge. Pass the real client IP from the header your CDN sets
(`CF-Connecting-IP`, `X-Forwarded-For`, …) instead. On a long-running PHP server (Swoole, RoadRunner)
prefer a queued job over `register_shutdown_function`.

## What each setup can see

| Setup                                                                                            | AI crawler hits                                                                                       | Human traffic + vitals         |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------ |
| Server probe (Next middleware, Worker, Hono, Express, own HTTP call)                             | Yes — agent, path, status and IP-origin checks (origin checks need an edge IP header or `trustProxy`) | No (pair with the page script) |
| Page script only (tag manager, CMS embed)                                                        | No — bots never execute JavaScript; the block stays `na`                                              | Yes                            |
| Hosted platform with no server hooks (Webflow, Wix, Squarespace, Shopify, Ghost, Framer, Bubble) | No server hook, so no probe                                                                           | Page script only               |

Never describe a script-only install as "you can see AI crawlers". The honest answer is a
server-side probe; the console shows `na` with a pointer to this page until one is installed.

A CDN that answers from cache never reaches origin middleware. The edge observer above runs before
the cache, so it sees those requests; nothing on the origin can see a cache hit, so "installed the
Node middleware and still see nothing" is usually a caching answer, not a crawler answer.

## Failure modes

The probe is a disposable signal: a failure is dropped, never retried and never allowed to break
the page. `onError` and `debug` are the only client-side signals; the console is the server-side
one. The Markdown middleware has its own, smaller failure surface.

| Scenario                                                                                                   | Default behavior                                                                                                                              | How to observe                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Collector unreachable, DNS/TLS error, or timeout (2 s default; 50 ms–30 s)                                 | The report is aborted or dropped; the page is unaffected; no retry.                                                                           | `onError({ path, error })`; `debug: true` warns once per instance; `watch.check()` returns `{ valid: false, reason: "unreachable" }`.                                                                     |
| Collector answers non-2xx (400 invalid payload, 413 body too large, 5xx)                                   | The report is dropped; no retry.                                                                                                              | `onError({ path, status })`; `debug` writes one warning; the SDK cannot see what the collector stored.                                                                                                    |
| Token is wrong/revoked, or the site is unverified                                                          | `/v1/probe` still answers `204` and stores nothing, so the SDK sees success.                                                                  | No `onError` or `debug`. `watch.check()` returns `{ valid: false, reason: "invalid" }` (the check endpoint answers `404`); `verify()` returns `false`. This is the "installed, no error, zero data" case. |
| Token missing at runtime (`/workers` resolver)                                                             | One `console.warn` naming `tokenName`; the wrapper calls your handler unwrapped and reports nothing. `onMissingToken: "throw"` fails instead. | The warning; `createAgentWatch` still throws at init for an empty literal.                                                                                                                                |
| Daily event cap reached (2,000 free / 20,000 paid)                                                         | The server stops writing and still answers `204`; the excess events are gone. The console marks the window as a lower bound.                  | Dashboard (Signals → Traffic). There is no client-side signal by design.                                                                                                                                  |
| Distinct-path cap reached (500 / 5,000)                                                                    | New paths go to the overflow bucket instead of new rows; already-seen paths keep counting.                                                    | The console shows the path-overflow count; the SDK does not see a status.                                                                                                                                 |
| Batch flush fails                                                                                          | That chunk is dropped, never retried; other chunks in the same flush still send. An isolate recycle loses the buffer.                         | `onError({ path: "/v1/probe/batch", status?, error?, events })`; `watch.flush()` resolves after the attempt, not after success.                                                                           |
| Two SDK instances (ESM + CJS in one process) or two lanes (origin probe + edge observer)                   | If both are wired, both report and nothing dedupes them; with batching, each instance has its own buffer.                                     | Hit counts roughly double. `check()` cannot detect it; keep one module system and one lane per site.                                                                                                      |
| Markdown: origin non-2xx/non-HTML, body over the 2 MB budget, read timeout (2 s default), or parse failure | The original HTML response is returned unchanged; a page never fails because of conversion.                                                   | `console.warn` once per instance: `markdown conversion failed; serving HTML for this instance`; the response stays `text/html`.                                                                           |
| Markdown: unclosed non-void `data-copy-ignore` open tag                                                    | The converter drops that subtree and everything after it from the Markdown variant; the response is still `200 text/markdown`.                | Fetch the URL with `Accept: text/markdown` and inspect the tail; there is no warning.                                                                                                                     |

### Probe rules

- `token` is the only required option. The one-step `/workers` wrapper is fail-open by default: a
  missing resolver token logs once and runs the handler unwrapped. Pass
  `onMissingToken: "throw"` to fail fast; `createAgentWatch({ token })` throws at init for an
  empty literal. Every other failure is silent by default (`onError` / `debug` make it visible).
- `endpoint` defaults to `https://visdenda.com`; `sendIp` and `skipBrowserNavigations` default to
  `true`; `timeoutMs` defaults to 2000; `trustProxy` defaults to `false`; batching is off;
  `sample` defaults to 1; `excludePrefixes` is empty; `dryRun` is off. `privacy: "ai-only"` sets
  `sendIp: false` and leaves the default navigation skip in place.
- `/v1/probe`, `/v1/probe/batch` and `/v1/probe/check` are never reported. If the collector shares
  an origin with your app (self-hosting it, or proxying those paths back to the same server), the
  probe's own POST would otherwise re-enter the wrapped handler, be reported again, and recurse
  until the subrequest limit. A collector mounted at a different path still needs excluding in the
  caller.
- Document navigations (`sec-fetch-mode: navigate` **and** `sec-fetch-dest: document` **and** an
  HTML `accept`) are skipped unless the referrer is a known AI host. This works on Firefox and
  Safari too: requiring `sec-ch-ua` would only skip Chromium and let other browsers' page views
  consume the crawler budget. No crawler or browser allow-list is involved.
- Empty user agents are dropped; user agents and paths over 512 characters are truncated, not
  dropped. An IP longer than 45 characters is dropped: the server schema rejects the whole event
  otherwise, and the failure is silent.
- `watch.check()` posts to `/v1/probe/check` and reports `{ valid: true }`, `{ valid: false,
  reason: "invalid" }` (bad token / unverified site) or `{ valid: false, reason: "unreachable" }`
  (network or collector error). `watch.verify()` is the boolean form
  (`(await check()).valid`) for a startup gate. Use one of them once after wiring: a typo
  otherwise surfaces as "installed, no error, zero data".
- No UA list ships in the package. Server-side matching means new crawlers are recognized without
  a client upgrade.
- No retries and no offline queue: a probe hit is a disposable signal, not billing data. Batching
  is opt-in and drops a failed batch instead of retrying it.
- The package ships ESM and CJS builds. Loading both in one process creates two SDK instances with
  two independent batch buffers — keep one module system per process.

## Markdown for agents

```ts
import { markdownNegotiation } from "@visdenda/agent-watch/markdown";

// Workers, Bun, Deno, edge runtimes
export default markdownNegotiation().wrapFetch((req, env) => env.ASSETS.fetch(req));

// Fetch-style middleware
const handler = markdownNegotiation({ markdownPaths: ["/", "/docs", "/pricing"] });
const response = await handler(request, (req) => fetch(req));
```

The middleware answers `Accept: text/markdown` with Markdown, merges `Vary: Accept`, adds an
`x-markdown-tokens` estimate, preserves an existing `content-signal` header, and falls back to
the original HTML on any failure. Browsers never see Markdown.

On runtimes with `caches` (Workers), pass `cache: { ttlMs: 300000 }` to reuse the converted
response for five minutes. Only 200 responses are stored, and only when the origin did not mark
the response as personalized (`set-cookie`, `cache-control: private|no-store`, `vary: cookie`).
The stored copy keeps `Vary: Accept` and uses `cache-control: max-age=<ttl>, private`: the TTL is
what the Cache API needs, and the two headers together stop an upstream CDN from storing the
Markdown variant under the bare URL and serving it to browsers. The response served to the client
is otherwise unchanged.

If you combine the Markdown middleware with the crawler probe, wrap the probe **outside** the
Markdown middleware (`probe(wrapFetch(markdown(handler)))`). The probe needs to see the final
`text/markdown` response to report `neg: "markdown"`; inside, it only ever sees HTML.

### Five pitfalls this package handles

1. **q-values** — `text/html;q=0.9` must beat `text/markdown;q=0.5`; equal q means Markdown.
2. **Vary must be merged, not set** — otherwise a CDN caches the Markdown variant and serves it
   to browsers.
3. **The internal re-fetch must rewrite `Accept`** to `text/html`, or the request recurses.
4. **Non-2xx / non-HTML / bodies over the budget must fall back** to the original response —
   conversion is an optimisation, never a failure mode.
5. **`content-signal` is preserved** exactly as the origin sent it; we never interpret it.

Options: `markdownPaths` (default: every page), `excludePatterns` (default: `/api`, `/_next`,
`/cdn-cgi`, static extensions), `budgetBytes` (2 MB), `timeoutMs` (2 s).

Detection is vendored in the product's audit: a `text/markdown` response **without**
`Vary: Accept` is a failure, because that is the configuration that poisons caches.

## Source

This repository is the public source mirror of `@visdenda/agent-watch`. Development happens in a
private monorepo; fixes are ported here before a release, and npm publishes from this repository
with provenance. Issues are welcome here.
