# Agent Watch Protocol

Draft. Wire contract for the crawler probe (`POST /v1/probe*`) and the client-side
`Accept: text/markdown` convention; `@visdenda/agent-watch` is the reference implementation.
Covers payload protocols 1–2.

## Scope

Wire contract only. Not covered: read APIs, MCP, post-ingest processing. The read model at the end
is a non-normative sketch for self-hosted collectors; it does not extend this contract.

## What stays private

Server-side, never on the wire: crawler identification (UA list, agent matching); IP-range and
reverse-DNS verification; verdict rules (`verified` / `unverified` / `not-checked`); aggregation and
roll-ups; daily event/path budgets and tiers. Responses never carry a verdict or quota signal, and
the protocol never answers `429`.

## Endpoints

| Request                | Body                      | Success                   | Errors                              |
| ---------------------- | ------------------------- | ------------------------- | ----------------------------------- |
| `POST /v1/probe`       | one event                 | `204`, no body            | `400`; `413` body over 4,096 chars  |
| `POST /v1/probe/batch` | `{ site, events[1..50] }` | `204`, no body            | `400`; `413` body over 32,768 chars |
| `POST /v1/probe/check` | `{ site }`                | `200`, `data.valid: true` | `400`; `404 NOT_FOUND`              |

- JSON; `Content-Type` is ignored and `Origin` is not checked (server-side callers send none).
  `site` is the only credential: a write-only site token (`vdc_…`), not a read credential, site
  id or domain. It can add hits for its site but cannot read data; do not publish it — rotate or
  revoke it to stop writes.
- `204` means accepted or deliberately dropped (unknown or revoked token, unverified site, no
  crawler match, exhausted budget). Never distinguish these cases.
- Errors use `{ "error": { "code", "message" }, "requestId"? }`. Any non-2xx is dropped; no retries.
- `x-agent-watch` optionally carries the client package version: `x.y.z` with an optional
  prerelease suffix, ≤ 32 chars; invalid values are ignored.

## Payload v2

Body of `/v1/probe`; each `events` element on `/v1/probe/batch` minus `site`. Limits are inclusive
character counts unless int; over-limit rejects the event.

| Field        | Type                     | Req | Limit        | Notes                                                                                                     |
| ------------ | ------------------------ | --- | ------------ | --------------------------------------------------------------------------------------------------------- |
| `site`       | string                   | yes | 8–64         | Token `vdc_…`.                                                                                            |
| `ua`         | string                   | yes | 1–512        | Raw `User-Agent`; empty invalid.                                                                          |
| `path`       | string                   | no  | ≤ 512        | Pathname; default `/`.                                                                                    |
| `status`     | int                      | no  | 100–599      | Observed status; `304` meaningful.                                                                        |
| `method`     | string                   | no  | 1–10         | `GET`\|`HEAD`\|`POST`\|`PUT`\|`PATCH`\|`DELETE`\|`OPTIONS`; omit when the adapter cannot see the request. |
| `ip`         | string                   | no  | ≤ 45         | First hop; not format-validated.                                                                          |
| `ref`        | string                   | no  | ≤ 1024       | Raw `Referer`; host kept only.                                                                            |
| `utm`        | string                   | no  | ≤ 64         | Normalized `utm_source`; only without `ref`.                                                              |
| `neg`        | `"html"` \| `"markdown"` | no  | —            | Negotiated format.                                                                                        |
| `dur`        | int                      | no  | 0–600000     | Handler time, ms.                                                                                         |
| `country`    | string                   | no  | `^[A-Z]{2}$` | Alpha-2; `XX`/`T1` → `400`.                                                                               |
| `colo`       | string                   | no  | `^[A-Z]{3}$` | Edge node, not visitor geography.                                                                         |
| `host`       | string                   | no  | 1–253        | Request authority; only with `webBotAuth`.                                                                |
| `webBotAuth` | object                   | no  | below        | RFC 9421 headers.                                                                                         |

`v: 2` is advisory: the reference collector ignores it and never dispatches on it. A missing `v`
does not downgrade the payload — the protocol is the field set, and 0.4.x sends the protocol-2 set
without the marker. Never reject on `v` or an unknown field.

### `webBotAuth`

Signed requests only; unsigned requests omit the object (unsigned is not forged).

| Payload key      | RFC 9421 header   | Limit  |
| ---------------- | ----------------- | ------ |
| `signatureAgent` | `Signature-Agent` | 1–1024 |
| `signatureInput` | `Signature-Input` | 1–4096 |
| `signature`      | `Signature`       | 1–4096 |

All three are required when the object is present.

## Batch

| Field    | Type   | Req | Limit                                            |
| -------- | ------ | --- | ------------------------------------------------ |
| `site`   | string | yes | 8–64                                             |
| `events` | array  | yes | 1–50 elements, each the event table minus `site` |

- Off by default: one `POST /v1/probe` per event. When enabled the SDK flushes at 20 events /
  5,000 ms by default; both clamp to 50 / 10,000 ms, and `waitUntil` keeps the invocation alive.
- Bodies split to ≤ 32 KiB; a failed batch is dropped, never retried. Request timeout 2,000 ms
  (configurable 50–30,000). The SDK never reports requests to its own ingest paths.

## Check

Request `{ "site": "vdc_…" }`.

| Result                | Response                                                                  |
| --------------------- | ------------------------------------------------------------------------- |
| Known, verified site  | `200` `{ "code": "OK", "message": "Success", "data": { "valid": true } }` |
| Unknown or unverified | `404` error envelope (`NOT_FOUND`), no site details                       |

`POST` keeps the token out of query strings. `200` + `data.valid === true` → valid; `404` →
invalid; anything else → unreachable.

## Versioning

- Protocol 1: `site`, `ua`, `path`, optional `status`, `ip`.
- Protocol 2 adds optional `ref`, `utm`, `neg`, `dur`, `country`, `colo`, `host`, `webBotAuth`, plus
  the `x-agent-watch` header; advisory `v` first appeared in package 0.5.0. The collector accepts
  protocol-1 payloads and must keep doing so, and never dispatches on `v`: 0.4.x carries the
  protocol-2 set with no marker.
- Protocol 3 is undefined; clients keep sending 2. Add-only: ignore unknown fields both ways, and a
  new optional field is not a bump. `method` (uppercase HTTP method) is such an add-only optional
  field; protocol 3 remains undefined.
- Package version ≠ protocol version: `0.4.0` first spoke protocol 2 (see
  `AGENT_WATCH_MIN_VERSION`); `0.9.x` still speaks 2.

## Markdown negotiation (client-side, optional)

`GET` only, and an explicit `text/markdown` with `q > 0` and `q ≥ q(text/html)`: a `200` HTML
response then becomes `text/markdown; charset=utf-8` with an integer `x-markdown-tokens` estimate,
and `accept` is merged into `Vary`. A `Range` header or a wildcard-only `Accept` never negotiates.
On non-200, non-HTML, over budget, timeout or parse failure the original response is returned
unchanged, and `Content-Signal` passes through untouched.

## Self-hosting checklist

- [ ] HTTPS on the three paths; parse JSON regardless of `Content-Type`; ignore unknown fields.
- [ ] `400` on schema violations, `413` over 4,096 / 32,768 chars, `400` over 50 events.
- [ ] Unknown, revoked or unverified `site` → `204` with no body; accepted and dropped look alike.
- [ ] `/check`: `200` with `data.valid: true`, else `404`; never leak site details.
- [ ] Never dispatch on `v`: accept a missing, `2` or larger marker; never reject on `v` or unknown
      fields; read `x-agent-watch` only when it matches `x.y.z` (optional prerelease, ≤ 32 chars).

## Compatibility

| Sender                 | Wire shape                                                                          | Handling                  |
| ---------------------- | ----------------------------------------------------------------------------------- | ------------------------- |
| Before 0.4.0           | `site, ua, path, status?, ip?`; no `v`                                              | Protocol 1.               |
| 0.4.0–0.4.x            | Protocol 2 field set; no `v`                                                        | Accept; never key on `v`. |
| 0.5.0+ (current 0.9.0) | Protocol 2 with `v: 2`; `host`/`webBotAuth` optional since 0.5.4; `method` optional | Protocol 2.               |
| Future clients         | May add fields; `v` absent, `2`, or larger                                          | Ignore unknown fields.    |

## Read model (reference, non-normative)

This section is explanatory only. Read APIs, their authentication, MCP and aggregation are **not**
part of the wire contract above, and a collector may expose none of them. It exists so a
self-hosted collector knows the minimum it has to retain.

Store one record per accepted event, built from the payload plus one collector-generated field:

| Field        | Source                | Notes                                       |
| ------------ | --------------------- | ------------------------------------------- |
| `site`       | payload               | Which site the event belongs to.            |
| `ua`         | payload               | Raw user agent; matching stays server-side. |
| `path`       | payload, default `/`  | Request pathname.                           |
| `status`     | payload, when known   | Absent for request-only wiring.             |
| `method`     | payload, when known   | Uppercase HTTP method; optional.            |
| `ip`         | payload, when sent    | Verification input; not a report field.     |
| `ref`        | payload, when present | Referrer; host is the useful part.          |
| `neg`        | payload, when present | `html` or `markdown`.                       |
| `receivedAt` | collector clock       | Ingest time, not the request time.          |

Aggregates are derived from those events, not stored as a second truth: group by day, agent, path
and status, with the agent matched from `ua`. Identity verdicts, budgets, retention, alerts and
cross-source joins are product decisions, not protocol ones.

The reference implementation in
[`examples/agent-watch-self-hosted-collector`](https://github.com/Visdenda/agent-watch/tree/main/examples/agent-watch-self-hosted-collector)
writes accepted events as JSONL and renders an HTML detail table; it performs no IP-range or
reverse-DNS verification.
