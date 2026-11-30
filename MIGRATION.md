# Migrating to 0.5

0.5.0 was the last rename window before 1.0. This page maps the pre-0.5 API to the current one.
Nothing here is a codemod, and none of the removed names survive as an alias; where a deprecation
window existed before removal, the table says so.

## Renames and removals

| Old                                   | New                                                                             | Removed in                  |
| ------------------------------------- | ------------------------------------------------------------------------------- | --------------------------- |
| `initVisdenda({ site })`              | `createAgentWatch({ token })`                                                   | 0.5.0                       |
| configuration key `site`              | configuration key `token`                                                       | 0.5.0                       |
| `withAgentProbe`                      | `wrapFetch` from `@visdenda/agent-watch/workers`, or `watch.wrapFetch()`        | 0.5.0                       |
| `wrapWorkerFetch`                     | `wrapFetch`                                                                     | 0.5.0 (deprecated in 0.3.0) |
| `WorkerHandler` (type)                | `FetchHandler` (type)                                                           | 0.5.0 (deprecated in 0.3.0) |
| `expressMiddleware`                   | `nodeMiddleware` (`@visdenda/agent-watch/node`)                                 | 0.5.0                       |
| `honoMiddleware`                      | `contextMiddleware` (`@visdenda/agent-watch/hono`)                              | 0.5.0                       |
| `nextMiddleware`                      | `requestMiddleware` (`@visdenda/agent-watch/next`)                              | 0.5.0                       |
| adapters exported from the root entry | root entry: `createAgentWatch` + types; adapters live on request-shape subpaths | 0.5.0                       |
| no protocol marker                    | `v: 2` on every event                                                           | 0.5.0                       |
| Node engine floor (`engines.node`)    | `>=18` (unchanged through 0.5.5; the package manifest is the source of truth)   | —                           |

## The wire field did not change

Only the configuration key was renamed. On the wire, the site token is still called `site`:

```ts
createAgentWatch({ token: "vdc_..." }); // configuration
// POST /v1/probe -> { "v": 2, "site": "vdc_...", "ua": "...", "path": "/" }
```

Do not rename `site` in a hand-written payload; the probe endpoints validate that field name.

## 0.3 / 0.4 → 0.5.5, minimal

Before (0.3.x and 0.4.x; 0.3 also accepted `withAgentProbe` / `wrapWorkerFetch`):

```ts
import { initVisdenda } from "@visdenda/agent-watch";

const watch = initVisdenda({ site: "vdc_your_token" });
export default { fetch: watch.wrapFetch((request, env, ctx) => env.ASSETS.fetch(request)) };
```

After (0.5.5; import only the request shape you need):

```ts
import { createAgentWatch } from "@visdenda/agent-watch";
// or: import { wrapFetch } from "@visdenda/agent-watch/workers";

const watch = createAgentWatch({ token: "vdc_your_token" });
export default { fetch: watch.wrapFetch((request, env, ctx) => env.ASSETS.fetch(request)) };
```

For the Node/Express, Hono and Next shapes, replace the old framework-named helper with
`nodeMiddleware`, `contextMiddleware` or `requestMiddleware`; their call signatures are unchanged.

## Protocol and versions

- 0.5.x sends `v: 2`; the collector never dispatches on `v`, so a 0.4.x payload without the marker
  is accepted unchanged.
- Package version is not protocol version. See [PROTOCOL.md](https://github.com/Visdenda/agent-watch/blob/main/PROTOCOL.md) for the wire contract.
- `AGENT_WATCH_MIN_VERSION` is a server-side constant (`0.4.0`), not a package field; see the
  compatibility table in [README.md](https://github.com/Visdenda/agent-watch/blob/main/README.md).
