# Self-hosted collector (reference)

A minimal, zero-dependency collector for `@visdenda/agent-watch` probes. It accepts the same three
ingest routes as the hosted collector, appends every event to a JSONL file, and serves a small
detail table so you can see what your site is reporting locally.

**This is a reference, not production verification.** It does not check vendor IP ranges, reverse
DNS or Web Bot Auth signatures, it has no retention or rotation policy, and the only access control
is an optional shared token. A matching user agent is a claim, not proof of identity. Use the hosted
Visdenda collector when you need verified crawler identity, retention, alerts or cross-source joins.

The collector binds loopback (`127.0.0.1:4319`) by default and is meant to run beside your dev
server. Do not expose it to the public internet.

## Quick start

```bash
cd examples/agent-watch-self-hosted-collector
npm install
node collector.mjs
# agent-watch self-hosted collector: http://127.0.0.1:4319
```

`npm install` brings in [`@visdenda/ai-crawler-directory`](https://www.npmjs.com/package/@visdenda/ai-crawler-directory)
for user-agent matching. Without it the collector still runs and records raw user agents.

Point the SDK at the collector instead of the hosted default:

```ts
import { createAgentWatch } from "@visdenda/agent-watch";

const watch = createAgentWatch({
  token: "vdc_your_site_token",
  endpoint: "http://127.0.0.1:4319",
});
```

The CLI can wire and verify the same endpoint:

```bash
# Wire the probe in your site project. If the installed CLI does not accept
# --endpoint on init, run `init` and set endpoint in the generated call.
npx @visdenda/agent-watch init --endpoint http://127.0.0.1:4319

# Verify the collector answers the check route (exit 0 = 200 + data.valid).
npx @visdenda/agent-watch check --token vdc_your_site_token --endpoint http://127.0.0.1:4319
```

`init` only writes wiring; it never writes the token to source. The collector's optional token is a
separate convenience for this example. When `AGENT_WATCH_TOKEN` is set (or
`createCollector({ token })` is called):

- `POST /v1/probe` and `/v1/probe/batch` answer `204` for a mismatched `site` and store nothing —
  the same ambiguity as the hosted protocol, where an unknown token is indistinguishable from an
  accepted event.
- `POST /v1/probe/check` answers `404`, so the CLI check can tell you the token is wrong.

When no token is configured, any non-empty `site` is accepted. Either way the check only proves the
collector is reachable — it does not verify that a Visdenda site exists.

Open <http://127.0.0.1:4319/> for the table, or `/api/events` for the normalized rows.

## Routes

| Request                | Body                      | Success                                     | Errors                                                   |
| ---------------------- | ------------------------- | ------------------------------------------- | -------------------------------------------------------- |
| `POST /v1/probe`       | one event object          | `204`, no body                              | `400` bad JSON/shape, `413` body > 64 KiB                |
| `POST /v1/probe/batch` | `{ site, events[1..50] }` | `204`, no body                              | `400` bad JSON/shape or > 50 events, `413` body > 64 KiB |
| `POST /v1/probe/check` | `{ site }`                | `200` success envelope (`data.valid: true`) | `400` bad JSON/shape, `404` token mismatch               |
| `GET /health`          | —                         | `200` plain text                            | —                                                        |
| `GET /api/events`      | —                         | `200` JSON array of normalized rows         | —                                                        |
| `GET /`                | —                         | `200` HTML detail table                     | —                                                        |

Anything else — including a wrong method on a known path — answers `404`. Error bodies use the
usual envelope: `{ "error": { "code", "message" } }`. The SDK treats non-2xx responses as dropped
probes, so this collector never retries or blocks a page.

## Data model

Each accepted event becomes one JSONL line (append-only, `appendFileSync`). The collector loads the
file at startup, ignores malformed lines, and rebuilds its in-memory aggregate.

| Field        | Meaning                                                             |
| ------------ | ------------------------------------------------------------------- |
| `receivedAt` | ISO timestamp assigned by the collector when the body was accepted  |
| `day`        | `YYYY-MM-DD` (UTC), derived from `receivedAt`                       |
| `site`       | The `site` value from the probe payload (the `vdc_…` token)         |
| `ua`         | Raw `User-Agent`, capped at 512 characters                          |
| `agent`      | Canonical agent from `matchCrawlerEntry`, or the raw UA (truncated) |
| `category`   | Directory category (`training`, `answer-fetch`, …) or `unknown`     |
| `path`       | Reported request path, default `/`, capped at 512 characters        |
| `status`     | Integer 100–599 when reported, otherwise `null`                     |
| `neg`        | `"html"`, `"markdown"` or `null`                                    |

`GET /api/events` returns these rows in arrival order. The HTML table groups them by
`day + agent + category + path + status` and shows:

| Column    | Source                           |
| --------- | -------------------------------- |
| Day       | `day`                            |
| Agent     | `agent`                          |
| Category  | `category`                       |
| Path      | `path`                           |
| Status    | `status` (`unknown` when absent) |
| Hits      | Group size                       |
| Last seen | Latest `receivedAt` in the group |

Rows sort by hits descending (then day descending, agent, category, path, status). The summary
shows total hits plus the counts for status `404`, `403` and `5xx` — useful when you want to see
which paths AI agents request that do not exist or are forbidden.

By default the file is `events.jsonl` in the current working directory. Delete it to reset; there
is no retention or compaction. One file per site is the simplest layout, because the table
intentionally has no site column.

## User-agent matching

The collector calls [`matchCrawlerEntry`](https://www.npmjs.com/package/@visdenda/ai-crawler-directory)
from `@visdenda/ai-crawler-directory`:

```ts
import { matchCrawlerEntry } from "@visdenda/ai-crawler-directory";

const entry = matchCrawlerEntry(request.headers["user-agent"]);
// { agent: "GPTBot", category: "training", ... } | null
```

- A match supplies `agent` and `category`.
- No match: `agent` becomes the raw user agent truncated to 48 characters and `category` becomes
  `"unknown"`.
- The import is dynamic and guarded. If the package is missing, or the installed version has no
  `matchCrawlerEntry`, the collector falls back to the documented `userAgents` list in
  `CRAWLER_DIRECTORY`, then to the raw UA. A directory failure never blocks ingest.

Matching is not verification. Any client can send `GPTBot`; only the hosted collector compares a
request with vendor-published IP ranges, forward-confirmed reverse DNS and Web Bot Auth.

## Embedding the collector

`createCollector` is exported for tests and for running it inside another Node process:

```js
import { createCollector } from "./collector.mjs";

const collector = createCollector({ port: 0, file: "/tmp/agent-watch.jsonl" });
const url = await collector.ready; // e.g. http://127.0.0.1:54321
// ... send probes to url ...
await collector.close();
```

`url` is available immediately for the configured host/port and is updated once the server is
listening (important with `port: 0`). `close()` is idempotent. `host`, `port`, `file` and `token`
are the only options.

## What the hosted collector adds

The hosted Visdenda collector is the production path for the same wire protocol:

- **Identity verification** — vendor-published IP ranges and forward-confirmed reverse DNS produce
  `verified`, `unverified` or `not-checked`, with the worst verdict winning for the day; Web Bot
  Auth signatures are checked when present.
- **Retention and budgets** — durable storage, daily event/path caps, token rotation and revocation.
- **Alerts and reporting** — changes in crawler traffic, 404/403 demand, and per-agent trends in the
  console.
- **Cross-source joins** — the same per-page evidence joins Search Console, GA4, competitor page
  changes, audits and AI visibility in one place.

See <https://visdenda.com/docs/npm> for the SDK and <https://visdenda.com/docs/probe-cli> for the CLI.
