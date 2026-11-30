# Adapter matrix

Each directory here is a **contract test for one adapter**: it installs the real publish tarball
(as a consumer would), makes one real HTTP request through the adapter, and asserts that exactly one
`POST /v1/probe` reaches a local collector with the expected payload.

The matrix is the evidence behind the README's "four request shapes" table — it is meant to be read
and re-run, not taken on faith.

## What is verified

| Directory  | Adapter entry                            | Stack                          | Asserts                                      |
| ---------- | ---------------------------------------- | ------------------------------ | -------------------------------------------- |
| `express/` | `nodeMiddleware` (`/node`)               | Express 5                      | `status` present, probe sent after response  |
| `fastify/` | `nodeMiddleware` (`/node`) + `.raw` glue | Fastify 5                      | `status` present, **404** carried faithfully |
| `hono/`    | `contextMiddleware` (`/hono`)            | Hono 4 on `@hono/node-server`  | `status` present after `await next()`        |
| `next/`    | `requestMiddleware` (`/next`)            | Next 16 (`proxy.js`)           | `status` absent (`no-status-source` lane)    |
| `next15/`  | `requestMiddleware` (`/next`)            | Next 15 (`middleware.ts`)      | same, plus the 15/16 file convention         |
| `workers/` | `wrapFetch` (`/workers`)                 | Cloudflare Workers (miniflare) | `ctx.waitUntil` lane, real outbound POST     |
| `bun/`     | `wrapFetch` (`/workers`)                 | Bun (`Bun.serve`)              | fire-and-forget lane (no `waitUntil`)        |
| `deno/`    | `wrapFetch` (`/workers`)                 | Deno (`Deno.serve`)            | fire-and-forget lane, `--allow-net` only     |

Shape rows (`express`, `fastify`, `hono`, `next`, `next15`, `workers`) run on **Node 22 and 24** in
CI (`.github/workflows/adapters.yml` here, and `agent-watch-adapters.yml` in the development
monorepo); Node 20 is not covered, it is EOL. Runtime rows (`bun`, `deno`) run once each — the app
runs on the runtime under test and Node is only the test harness.

Every case asserts the same invariants: one request, path `/v1/probe`, `v: 2`, `site` (the
`vdc_…` token), `ua`, `path`, and the `x-agent-watch` version header. Retries are a protocol
violation, so "more than one request" fails the test.

## Which frameworks get a row

A row is a _shape_ or a _runtime_, never a framework version:

- **shape**: `fetch` handler, Node `(req, res, next)`, `context + next()`, request-only hook;
- **runtime**: Node, workerd (Workers), Bun, Deno.

So `Express 4` does not get its own row: its glue is byte-identical to Express 5 (plain Node
objects plus `res.on("finish")`) — that difference belongs in the README, not in CI. The same goes
for NestJS (Express underneath), Koa and Polka (same `(req, res, next)` call), and Astro / SvelteKit
/ Nuxt (a six-line hook on top of a shape already covered).

That is the full list — **eight rows, the cap** (four shapes × their runtimes). Adding one means
retiring one; a row that stays red for 30 days, or whose framework drops below a meaningful
installed base, is removed and noted in the changelog.

## Type checks

The runtime rows above prove the adapter _runs_. They say nothing about whether the shipped
declarations fit the framework's own types — and that is where users actually fail first, in the
editor, usually followed by `as any`.

`types/` is a separate fixture for exactly that. It is not a matrix row: it has no runtime, it needs
only the packed tarball, and it type-checks four files a user would plausibly write:

| File             | What it must accept                                                                  |
| ---------------- | ------------------------------------------------------------------------------------ |
| `src/express.ts` | `app.use(nodeMiddleware(...))` against Express's own `RequestHandler`                |
| `src/fastify.ts` | `probe(request.raw, reply.raw, done)` plus a negative control (without `.raw` fails) |
| `src/hono.ts`    | `app.use("*", contextMiddleware(...))` against Hono's `MiddlewareHandler`            |
| `src/worker.ts`  | `wrapFetch(...)` assigned into `ExportedHandler<Env>`, plus a negative return type   |

Three `tsconfig`s run over it: `NodeNext` (the `node16` resolution path), `Bundler`, and one with
`@cloudflare/workers-types` for the Worker ABI. `exactOptionalPropertyTypes` is on, because that is
where structural acceptance of framework objects actually breaks.

The negative controls are `@ts-expect-error` lines: if the declarations ever loosen to the point of
accepting anything, the directive becomes unused and the check fails. A fixture that cannot fail is
not a check.

It found two real defects on its first run — optional `url`/`originalUrl` rejected Node's
`string | undefined` under `exactOptionalPropertyTypes`, and `FetchHandler`'s `...args: never[]`
turned the README's own `(request, env, ctx) => env.ASSETS.fetch(request)` into a type error. Both
are fixed in 0.5.5.

```bash
cd examples/agent-watch-adapters/types
npm install --no-package-lock --no-audit --no-fund
npm run check
```

## Run it locally

The tarball is the input, so build it first — `pack.mjs` runs the package's own publish gates
(`build` + `publint` + `attw` + install smoke) and copies the packed artifact out:

```bash
# repo root (monorepo or this mirror — pack.mjs detects the layout)
node examples/agent-watch-adapters/pack.mjs

cd examples/agent-watch-adapters/express
npm install --no-package-lock --no-audit --no-fund
npm test
```

`next` and `next15` additionally need a build (`npm run build` then `npm test`), and `workers`
needs `npm run build` (esbuild) before `npm test`; that is what CI does. The runtime rows keep the
harness on Node and run the app on the runtime under test:

```bash
cd examples/agent-watch-adapters/bun
npm test                       # finds `bun` on PATH
BUN_BIN=/path/to/bun npm test  # or point at a specific binary

cd ../deno
DENO_BIN=/path/to/deno npm test   # the harness passes `--allow-net`
```

In this mirror, run `npm ci` at the repository root first: `pack.mjs` builds with the package's dev
dependencies (`esbuild`, `typescript`).

## Adding a framework

A new adapter is a directory with a `package.json` (`"@visdenda/agent-watch":
"file:../.artifacts/agent-watch.tgz"`), a minimal app, and a `test.mjs` whose exit code is the
result. Then add one entry to the `adapter` matrix list — there is a single matrix job, not one job
per framework.

Keep the dependency set minimal and pinned exactly; there is no lockfile on purpose, because the
`file:` dependency points at a tarball that is rebuilt on every run (a committed integrity hash
would be stale immediately).

## Why this shape

A unit test that calls the adapter function in the same process proves the function, not the
integration. The gaps that break users — a middleware that never runs, a response hook that fires
before the status is known, a bundler that cannot resolve the entry — only show up when a real
framework serves a real request. That is the only thing these examples do.
