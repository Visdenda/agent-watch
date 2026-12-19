# Changelog

## 0.11.0 — 2026-12-19

### Changed

- `detect --json` now emits dynamic route pattern params with `:slug` (e.g. `/blog/:slug`) so
  CLI output matches the backend GitHub analyzer and `ArticleStructureProfile` contract.
- `agentWatch.installed` now means `@visdenda/agent-watch` is declared **and** wired (probe import
  or Markdown negotiation detected). A repo with only the dependency declared reports
  `installed: false`, so the console/backend generates the independent wiring PR instead of
  treating the missing wiring as installed; `version` still reflects the declared dependency.
  Wiring PRs install the matching `^0.11.0` range from the shared contract constant.
- Additive accuracy only: zero runtime dependencies, exports and wire protocol unchanged.

## 0.10.0 — 2026-12-18

### Added

- **`detect [dir] [--json]`.** Read-only project detection command printing the canonical
  `ProjectProfile` (`framework`, `frameworkVersion`, `router`, `entry`, `packageManager`,
  `agentWatch { installed, version, probePath, markdownNegotiation }`, `markdownNegotiation`,
  `contentConventions { contentRoot, routePattern, fileExtensions, frontmatterFields,
  usesDataArray, imagePathPattern }`, `confidence`, `reasons`, `detectedAt`). The JSON shape
  matches `projectProfileSchema` in the Visdenda contracts and is shared with the backend GitHub
  repository analyzer. `--framework` overrides detection like `init`; invalid directories exit `2`
  with a clean one-line error.
- **Shared ProjectProfile detector.** `detectProjectProfile(root)` (exported from the CLI module;
  type-only `ProjectProfile` types also exported from the root and CLI entries) and the existing
  `detectProject` (used by `init`/`doctor`) now run the same analysis, so framework detection
  cannot drift between commands. Content conventions are detected with a bounded, read-only scan
  (file/directory/byte limits; ignores `node_modules`, `.git`, `dist`, `build` and other build
  output): Markdown/MDX files, frontmatter keys, route pattern, image directory pattern and
  data-array content (`export const posts = [...]`, `articles`, …).
- **`vite` framework detection.** `vite` is accepted by `--framework` and detected from a direct
  `vite` dependency (after the framework adapters and Workers), aligning the CLI framework list
  with the contracts. `init` treats it as a manual/edge wiring plan.

### Changed

- `packageManager` in `ProjectProfile` is `unknown` when no `packageManager` field or lockfile is
  found; `init`/`detectProject` keep the existing `npm` fallback for their install command.
- `agent-watch detect` (and `init`) now export `ProjectProfile` types from the root entry as
  type-only declarations; library runtime exports and the wire protocol are unchanged.
- The tarball hard cap moves from 76 KB to 88 KB to cover `detect`/`ProjectProfile` and the
  shared detector in `dist/cli.mjs`; the publish gate still fails on runaway growth.

### Docs

- README documents `detect --json`, the `ProjectProfile` JSON example and field semantics, and
  adds a 0.10.x compatibility-table row.

## 0.9.0 — 2026-12-14

### Added

- **`doctor` and `ci`.** `doctor` checks the project wiring, the site token, the collector and
  `POST /v1/probe/check`, with exit codes `0/1/2/3`. `doctor --verify --url <page>` sends one GET
  with `--ua` (default `GPTBot/1.1`), then polls the collector's `GET /api/events` for the event.
  `ci` is the non-interactive form: `--url`, `--token` and `--endpoint` are required. Hosted
  collectors have no read-back, so delivery verification needs a self-hosted collector.
- **`init --verify`.** After writing the wiring, `init` runs the same static/check path as
  `doctor` (no delivery probe). The JSON plan gains a `verification` field.
- **`report --with-citations` / `explain --with-citations`.** Join the same-window GEO citation
  ledger by normalized pathname: a `Citations` column on top paths, `cited N` on demand rows, and
  an explain verdict (cited / outside the top cited pages / no sampling). The GEO read is
  fail-soft; JSON gains `citations` (null when the flag is absent).
- **`report --with-referrals`.** Print the same-window AI referral block: `referrer`-observed
  clicks as the headline, UTM-only clicks as **claimed** (self-declared, not verified), and
  pre-provenance rows separately. No extra request; JSON gains `referrals` (null when the flag is
  absent).
- **Probe `method`.** The payload accepts an optional uppercase HTTP method (GET, HEAD, POST, PUT,
  PATCH, DELETE, OPTIONS). Adapters that see the request report it. It is an add-only optional
  field, not a protocol bump; protocol 3 remains undefined. The hosted read model stores it and
  exposes a `headHits` subset per agent, so HEAD traffic is visible without changing total hits.

### Changed

- The tarball hard cap moves from 72 KB to 76 KB to cover `doctor`/`ci` and the citation join; the
  publish gate still fails on runaway growth.

### Docs

- README covers `doctor`/`ci`, `init --verify`, `report --with-citations`, the optional `method`
  field, and the self-hosted `GET /api/events` read-back.
- `PROTOCOL.md` lists `method` in the payload v2 table and keeps the add-only rule.

## 0.8.0 — 2026-12-14

### Added

- **Self-hosted collectors end to end.** `init --endpoint <url>` writes a custom collector origin
  into the generated wiring instead of the hosted default, and `check --endpoint <url>` (or
  `VISDENDA_ENDPOINT`) verifies a token against that collector. The probe already accepted
  `endpoint`; the CLI now helps wire and verify it.
- **Read commands.** `report` summarizes AI crawler traffic for one site over the last 7, 28 or 30
  days (default 7), Markdown by default and one JSON document with `--json`. `explain <path>`
  applies the same read to one URL and filters the demand signals to that path. Both need a read
  API key (`VISDENDA_API_KEY` / `--api-key`, issued as `sk_...`) and a site id (`VISDENDA_SITE` /
  `--site`); the `vdc_...` site token is write-only and cannot read reports. `explain` exits `0`
  when the path has no matching demand row: no signal is a valid answer.
- **`mock --explain`** decodes user-agent names through `@visdenda/ai-crawler-directory` `>= 0.4.0`.
  The package stays optional, so the core keeps zero runtime dependencies.
- **`@visdenda/ai-crawler-directory` matchers.** That package now exports `matchCrawlerEntry` /
  `matchCrawlerToken`, the same longest-match UA lookup `mock --explain` uses.
- **Reference self-hosted collector** at `examples/agent-watch-self-hosted-collector/`: Node 18+,
  append-only JSONL, an HTML detail table, `@visdenda/ai-crawler-directory` for agent names, and no
  IP or reverse-DNS verification.

### Changed

- The tarball hard cap moves from 60 KB to 72 KB to cover the read CLI (`report`/`explain`); the
  publish gate still fails on runaway growth.

### Docs

- README gains **Self-hosting the collector** (`endpoint` wiring, `init`/`check --endpoint`, the
  reference collector, the minimal stored fields, and what the hosted collector adds: identity
  verification, retention/budgets, alerts and cross-source joins) and **Reading the data** (the site
  token is write-only; `report`/`explain` need a read API key plus a site id; a self-hosted store
  needs its own read endpoint).
- **Status and demand signals** are documented: `wrapFetch`, Hono and Node adapters capture the real
  status; request-only middleware (Next middleware, Nuxt event handler, TanStack Start) cannot, so
  demand signals need a route-handler wrapper or a later `probe({ status })`.
- `PROTOCOL.md` adds a non-normative read-model sketch (stored fields plus day/agent/path/status
  aggregation) and keeps read APIs and MCP out of the wire contract. The compatibility table now
  reads 0.8.0 as current; the wire format is unchanged.
- Current-package version references in the link-building docs move to `agent-watch` 0.8.0 and
  `ai-crawler-directory` 0.4.0; historical ledger rows and changelog entries are untouched.

## 0.7.1 — 2026-12-08

### Fixed

- **`init` picks the Worker lane for Astro on Cloudflare.** When `wrangler.jsonc` / `wrangler.json`
  / `wrangler.toml` `main` points at a user-owned entry file and the project has `astro` +
  `@astrojs/cloudflare`, `init` plans the Workers `wrapFetch` entry instead of `src/middleware.ts`:
  the entry sees `/v1`, `/api` and cached HTML that Astro middleware never sees, and wiring both
  lanes counts every hit twice. The plan warns explicitly, and an entry that already imports the
  package is reported so no second wrap is added.
- **Generated wiring reads `VISDENDA_TOKEN` from the environment.** Workers keep the per-request
  resolver; Next, Astro, SvelteKit (`$env/dynamic/private`), Nuxt, React Router, Bun and Deno read
  the environment first and keep the placeholder only as a fallback. Hono and the manual snippet
  still use the placeholder, as documented.
- **Package manager detection walks to the workspace root.** `pnpm-lock.yaml`,
  `pnpm-workspace.yaml`, a `packageManager` field and other lockfiles above the project directory
  are found, so a monorepo app reports pnpm/yarn/bun instead of defaulting to npm and prints the
  matching install command.
- **`mock` prints the useful fields.** The human event line carries `status` and `neg`;
  `--verbose` prints each full payload (site token redacted) to stderr.

### Docs

- The site-token location is **Signals → Traffic** everywhere; the console guide also points at
  the current `Pages → Demand` path instead of the retired Search nav.

## 0.7.0 — 2026-12-08

### Added

- **Probe CLI.** The package now ships an `agent-watch` bin (`npx @visdenda/agent-watch init`,
  `check`, `mock`). The CLI is a separate ESM entry (`dist/cli.mjs`, Node 18+, shebang) and is not
  part of any library entry or client bundle.
- `init` detects the framework (Workers, Next, Astro, SvelteKit, Nuxt, React Router, Hono, Express,
  Fastify, Koa, Bun, Deno), writes only new files or `// agent-watch:start` marker blocks, never
  writes the token to source, and prints the secret step that remains. `--dry-run` prints the
  plan without writing, `--yes` skips confirmation, `--force` overwrites a file without markers,
  `--framework` overrides detection, and `--json` prints the plan as one document.
- `check` verifies a site token (`VISDENDA_TOKEN` by default) with stable exit codes: `0` valid,
  `1` invalid token or unverified site, `2` usage error or missing token, `3` collector unreachable
  or timeout. `--json` prints the machine-readable result.
- `mock` runs an in-memory loopback collector (`127.0.0.1:4319` by default) with `/v1/probe`,
  `/v1/probe/batch` and `/v1/probe/check`, so local `wrangler dev` / `astro dev` can be verified
  without the hosted collector. Supports `--once`, `--quiet`, `--json` and `--port 0`.
- The tarball budget rises from 50 KB to a 60 KB hard cap to cover the CLI; the publish gate now
  runs `dist/cli.mjs --help` / `--version` against the staged file.

### Docs

- Probe CLI guide: https://visdenda.com/docs/probe-cli (init, check, mock, options, exit codes).

## 0.6.0 — 2026-12-08

### Added

- **Worker token resolver.** `wrapFetch` from `@visdenda/agent-watch/workers` now accepts
  `token: (env: Env) => env.VISDENDA_TOKEN` as well as a string. The wrapper caches one probe
  instance per resolved token, so secret rotation needs no isolate-level cache in user code. The
  README and install guide show the complete `wrangler secret` + `app.fetch` snippet.
- **Fail-open missing token.** The one-step `/workers` wrapper logs one warning naming
  `tokenName` and calls the handler unwrapped when the resolver returns nothing; a missing secret
  no longer 500s the Worker. `onMissingToken: "throw"` restores fail-fast. `createAgentWatch`
  still throws at init for an empty literal.
- **Standalone self-check.** `checkProbe(token | options)` and `verifyProbe(...)` are exported from
  the root and `/workers` entries, so one-step `wrapFetch` users can verify a token without
  creating an instance. They return the same `{ valid, reason }` result as `watch.check()`.
- **Noise and volume controls.** `excludePrefixes` skips `/api`, `/v1`, `/mcp`, health checks and
  similar paths by segment; `sample` keeps a fraction (number or `{ human, bot }`, where `human`
  is a browser document navigation); `privacy: "ai-only"` drops the IP and keeps crawlers plus AI
  referrals; `dryRun: true` logs the exact URL and JSON body without sending it.
- **Typed fetch handler.** `FetchHandler<Env, Ctx>` names the two runtime positions instead of
  `...args: any[]`; docs examples annotate `(request, env: Env, ctx: ExecutionContext)`.

### Docs

- Token model clarified: write-only ingest credential; anyone with it can add hits and burn the
  cap but cannot read data; revoke is immediate and rotation keeps the old token for 30 days.
- `/v1/probe` and `/v1/probe/batch` are documented as `204`; `/v1/probe/check` as `200` with
  `{ "data": { "valid": true } }`, `404` when invalid.
- Added a defaults table, a Worker blind-spots section (wrap only `fetch`; assets/run_worker_first,
  Caching API, WAF), a bundle-impact note (~4 KB gzip for the `/workers` entry; 0 bytes client),
  and a four-step AI visibility quickstart (probe, Markdown, robots.txt, llms.txt).

## 0.5.5 — 2026-11-30

### Docs

- `PROTOCOL.md` (draft): the probe wire contract for protocols 1–2 plus the client-side
  `Accept: text/markdown` convention, so a collector can be self-hosted. Crawler identification,
  IP and reverse-DNS verification, verdict rules, aggregation and budgets stay server-side and are
  documented as private.
- `CHANGELOG.md` stops shipping inside the tarball: the 1.0 budget caps the package at 50 KB and npm
  renders only the README. The file stays in the repository and in the public mirror.
- `MIGRATION.md`: the 0.3/0.4 → 0.5 rename table (`initVisdenda` → `createAgentWatch`, the `site` →
  `token` configuration key, the removed framework-named helpers) plus the reminder that the wire
  field is still `site`. The README adds a package × protocol × runtime compatibility table, a
  field-by-field privacy statement, and a failure-mode table (scenario → default behavior → how to
  observe it).
- npm rollback is documented in `docs/operations/public-distribution.md §9`: `npm deprecate` plus
  `dist-tag` moves, never `unpublish`, with the tag and Registry interactions spelled out.

### Fixed

- Two public type defects, both found by the new type fixture under
  `examples/agent-watch-adapters/types/` and invisible at runtime: `nodeMiddleware` declared its
  optional `url`/`originalUrl` as `?: string`, which rejects Node's `string | undefined` under a
  consumer's `exactOptionalPropertyTypes` (Fastify's `request.raw` could not be passed without a
  cast); and `FetchHandler` used `...args: never[]`, so the documented
  `wrapFetch(config, (request, env, ctx) => env.ASSETS.fetch(request))` inferred `env` as `never`
  and failed to type-check inside an `ExportedHandler`. The rest parameter is now `any[]` — the
  extra positions are the runtime's, not ours — and `MIGRATION.md` stays out of the tarball (linked
  from the README, shipped in the public mirror) so the package keeps headroom under the 50 KB cap.
- Markdown conversion now drops whole subtrees marked `data-copy-ignore`, the same convention the
  site-side "Copy page" action already follows. Interactive chrome that sighted readers never see —
  the search dialog and its keyboard hints, the mobile table of contents, header eyebrow labels —
  no longer leaks into what `markdownNegotiation` answers with, or into the `.md` rendering of the
  same page. Removal is tag-balanced (void and self-closing elements included), and an unclosed
  marker drops the rest of the document, which matches the converter's existing "a missing tag must
  not break the page" tolerance. Pages without the marker convert byte-identically, and the public
  API is unchanged.
- Fixed the tokenizer losing everything after a self-closing stateful tag (`<a/>`, `<pre/>`,
  `<ul/>`, `<ol/>`, `<table/>`, `<blockquote/>`) or after an unclosed `<a>`: those states were never
  released, so the rest of the page landed in a link buffer, a code fence or a list — in the worst
  case the conversion produced no document at all. A self-closing state tag is now an empty element,
  and a leftover link buffer is flushed as text at the end instead of being dropped. Only tags whose
  dangling state swallows text are covered: `td`/`th`/`tr` keep their previous behavior because
  their state cannot escape a table.

## 0.5.4 — 2026-11-23

### Added

- Web Bot Auth capture: when a request arrives signed (RFC 9421 `Signature-Agent`,
  `Signature-Input` and `Signature`), the probe now reports those three headers and the request
  host, so the collector can verify the request against the vendor's published key directory
  instead of trusting a user agent. This is additive to protocol v2: the new payload fields are
  optional, probes that predate them keep working unchanged, and unsigned requests produce the
  same payload as before.

## 0.5.3 — 2026-11-18

### Packaging

- `repository` and `bugs` now use the organization's canonical spelling (`Visdenda/agent-watch`).
  npm compares `repository.url` against the GitHub OIDC claim when a release is published with
  provenance, and the lowercase owner failed that check with `E422`. No runtime change.

## 0.5.2 — 2026-11-15

### Fixed

- A probe that shares an origin with the collector no longer reports itself. `send()` posts to
  `/v1/probe*`, and because that POST is not a browser navigation the wrapped handler used to see
  it, report it again, and recurse until the subrequest limit. Those three ingest paths are now
  skipped before any payload is built. Self-hosting the collector inside the same app (Visdenda's
  own Worker included) now needs no path exclusion in user code; a collector mounted elsewhere
  still has to be excluded by the caller.

## 0.5.1 — 2026-11-15

### Packaging

- Publish gates resolve `publint` and `attw` from `node_modules/.bin` instead of `pnpm exec`, so the
  public source mirror runs the same gates without a pnpm installation. No runtime change.

## 0.5.0 — 2026-11-12

### Changed (breaking; pre-1.0)

- The factory is `createAgentWatch({ token })`. `initVisdenda` is gone, and the configuration key
  is `token` (the `vdc_...` site token), not `site` — the wire field keeps the protocol name
  `site`. Payloads now carry `v: 2`; the collector accepts payloads without it as protocol 1.
- The package is split into request-shape entry points: `.`, `./workers` (`wrapFetch`), `./node`
  (`nodeMiddleware`), `./hono` (`contextMiddleware`), `./next` (`requestMiddleware`) and
  `./markdown`. The root entry exports only `createAgentWatch`, protocol types and the referrer
  helpers, so a Worker no longer bundles the Node adapter. The framework-named exports
  (`expressMiddleware`, `honoMiddleware`, `nextMiddleware`) and the aliases `wrapWorkerFetch` /
  `withAgentProbe` remain removed — the package has no framework or brand dependency.
- README and the docs page now include a PHP-FPM example and state why the probe takes a site
  token instead of a domain: a domain would let anyone post hits for any site and there would be
  no way to revoke a sender; the token is write-only and rotating it stops forged writes.
- Server-side identity verification is documented: a user agent is not proof. The collector now
  checks the vendor's published IP ranges (OpenAI, Anthropic, Perplexity, Google, Bing,
  DuckDuckGo, …) and forward-confirmed reverse DNS, and only marks a hit `unverified` when the
  official data says so. See "How crawler identity is verified" in the README.

## 0.4.1 — 2026-11-10

### Added

- `onError` and `debug: true` make report failures visible: network errors, timeouts and
  non-2xx responses were previously swallowed with no trace. `onError` receives
  `{ path, status?, error?, events? }`; `debug` warns once per instance with a pointer to
  `watch.check()`. `onError` wins when both are set, and a throwing callback is ignored.

### Performance

- Plain-object header lookups (Express/Fastify) take a direct lowercase-key hit instead of
  scanning and lowercasing every key for each of the ~13 header reads per event. Mixed-case
  keys still fall back to the case-insensitive scan.
- Batch mode serializes each event once at enqueue and assembles the `/v1/probe/batch` body
  from those strings, instead of measuring each event with one `JSON.stringify` at flush and
  then serializing the whole batch again.

### Packaging

- The published ESM/CJS bundles are minified. Raw `dist/index.mjs` drops from 15.9 kB to
  7.6 kB and the unpacked package from 116 kB to 81 kB; the tree-shaken runtime cost is
  unchanged (bundle size was already measured after minification).

## 0.4.0 — 2026-11-06

### Added

- Probe payload v2: `ref` (referrer), `utm` (fallback), `neg` (html/markdown), `dur` (handler
  time), `country`, `colo`, plus the `x-agent-watch` version header on every report.
- `trustProxy` — `x-forwarded-for` is only trusted when this is explicitly enabled; the default
  remains `cf-connecting-ip`.
- Optional batching (`batch: { maxEvents, flushMs }`, off by default) posting to
  `/v1/probe/batch`; a failed batch is dropped, never retried.
- `markdownNegotiation({ cache: { ttlMs } })` — optional Cache API reuse of converted Markdown
  (200 only, `Vary: Accept` and `private` kept on the stored copy, personalized responses skipped).
- AI-referrer navigations (`chatgpt.com`, `perplexity.ai`, `claude.ai`, …) are no longer skipped
  as browser navigations.
- `isAiReferrerHost` / `normalizeUtmSource` helpers, and `watch.flush()` for batching.

### Changed

- User agents over 512 characters are truncated instead of dropped; paths are truncated the same
  way (the server schema rejects, not truncates, so an over-long path used to drop the event).
- Machine files (`/robots.txt`, `/llms.txt`, sitemaps, `.md`) are reported like any other request;
  the server counts them separately from page crawls.
- The Markdown guide now states the required wrapper order: the probe must sit **outside** the
  Markdown middleware so it sees the final response and can report `neg`.

### Fixed

- Payload size limits are enforced client-side: `path` ≤ 512, IP ≤ 45 characters, and every batch
  is clamped to 50 events / 32 KB. Previously an over-long value made the collector answer 400/413,
  the SDK swallowed it, and the event disappeared with no trace.
- Batching: `maxEvents` / `flushMs` are clamped to the server contract, a batch is split by body
  size instead of being rejected as a whole, `waitUntil` is registered before a `maxEvents` flush,
  and concurrent flushes are serialised so an in-flight batch cannot be released early.
- `watch.check()` verifies a token against `/v1/probe/check` and distinguishes an invalid token
  from an unreachable collector, so a wiring mistake is diagnosable from inside the process.
  `watch.verify()` is the boolean form for a startup gate.
- Publishing from CI can opt into npm provenance with `AGENT_WATCH_PROVENANCE=true`
  (requires `id-token: write` and a public repository); local publishes are unaffected.
- Handlers that throw now report `status: 500` before rethrowing (`wrapFetch`, `withAgentProbe`,
  `honoMiddleware`); crawler hits on broken paths used to be invisible.
- Browser-navigation detection is engine-neutral (`sec-fetch-mode` + `sec-fetch-dest` + an HTML
  accept) instead of requiring Chromium client hints. Firefox and Safari page views were being
  reported as probe events and consumed the crawler event budget.
- Markdown cache hits keep `Vary: Accept` and carry `cache-control: max-age=<ttl>, private`;
  personalized origin responses are not cached at all. The previous stored copy dropped `vary`,
  which let an upstream CDN cache the Markdown variant under the bare URL.
- `markdownPaths` matching is documented precisely: `"/"` matches the home page only (prefixes
  match whole segments, so `/docs` does not match `/docs2`) — leave the option unset for the whole
  site, or write `["/", "/docs"]` for home plus a section.
- Express middleware attaches `finish` before calling `next()` and no longer sends the query
  string as `path`; Next middleware accepts an optional `waitUntil` callback.
- Country is also read from `x-vercel-ip-country` and Netlify's `x-nf-geo`; with `trustProxy`,
  `x-real-ip` / `true-client-ip` / `fly-client-ip` are accepted as IP sources.
- `dur` uses a monotonic clock, and the Markdown body read is capped while streaming instead of
  buffering an unbounded response. `./package.json` is exported for tooling.

### Packaging

- ESM and CJS consumers now get the matching declaration format: the `import` condition points at
  `.d.mts`, the `require` condition at `.d.ts`. 0.3.0 shipped one `.d.ts` for both, so an ESM
  consumer under `moduleResolution: node16`/`nodenext` saw CJS types over an ESM implementation
  (`publint` / `attw` FalseCJS).
- `typesVersions` maps the `./markdown` subpath for legacy `moduleResolution: node10`, where
  `exports` is ignored; 0.3.0 could not resolve that subpath at all in that mode.
- Relative imports in the published declarations use explicit `.js` specifiers, which is what
  makes the `.d.mts` / `.d.ts` split resolve correctly under both module systems.
- `pnpm check:package` is now a release gate: `publint`, `attw` (node10 / node16 CJS / node16 ESM /
  bundler) and an install smoke that packs the tarball and exercises ESM `import`, CJS `require`
  and a TypeScript `nodenext` compile. `publish:npm` runs the same gate before publishing.

## 0.3.0 — 2026-11-06

### Added

- `wrapFetch(config, handler)` — the fetch wrapper under a runtime-neutral name. It is the same
  function as `wrapWorkerFetch` (kept as a deprecated alias): Workers, Bun, Deno, Vercel Edge and
  Netlify Edge all hand you `Request`/`Response`, so there is no per-platform adapter to install.
- `markdownNegotiation().wrapFetch(...)` — same alias for the Markdown middleware.

### Docs

- The install guide is organised by **request shape** (fetch / Node `(req, res, next)` / Next
  middleware) instead of by framework, which is what kept "is there an adapter for mine?" open.
- The Fastify hook (`req.raw` / `reply.raw`) is documented and was verified against Fastify 5.12:
  200 and 503 are recorded with the real status, and modern browser navigations are skipped.

## 0.2.1 — 2026-11-06

- Fix packaging: 0.2.0 shipped with `exports` pointing at `./src/*.ts` — files that are not in
  the tarball — so an installed copy failed to resolve. `npm publish` now runs through
  `publish.mjs`, which stages a manifest whose `main`/`module`/`types`/`exports` point at `dist`.
  0.2.0 is deprecated; use 0.2.1.

## 0.2.0 — 2026-11-05

First public release.

### Crawler probe (`@visdenda/agent-watch`)

- `initVisdenda({ site })` — one required option; a missing token throws at init (wiring error,
  not runtime noise). Every other failure is swallowed: the probe never breaks a page.
- Fire-and-forget `POST /v1/probe` per request with `{ site, ua, path, status?, ip? }`.
- Framework adapters: Next.js middleware (request-only), Cloudflare Worker
  (`wrapWorkerFetch`, rides `ctx.waitUntil`), Hono and Express (response-aware).
- Skips modern browser navigations (`sec-fetch-mode: navigate` **and** `sec-ch-ua`); no crawler
  or browser allow-list ships in the package — server-side matching means new crawlers are
  recognized without a client upgrade.
- First-hop client IP (`cf-connecting-ip` / first `x-forwarded-for` segment) is on by default
  (`sendIp: false` to disable); it is used server-side for ASN aggregation, never stored.

### Markdown negotiation (`@visdenda/agent-watch/markdown`)

- Answers `Accept: text/markdown` with Markdown: q-value negotiation, single internal re-fetch
  with a rewritten `Accept: text/html` (no recursion), non-2xx / non-HTML / over-budget bodies
  fall back to the original HTML.
- Merges `Vary: Accept` (never overwrites), adds an `x-markdown-tokens` estimate, and sets
  `cache-control: no-store` on the Markdown variant.
- `content-signal` is only preserved, never injected: if the origin did not declare one, the
  Markdown response does not add one — the package never speaks for the site owner on training
  or input authorization.
