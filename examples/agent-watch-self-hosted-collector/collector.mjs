#!/usr/bin/env node
/**
 * Reference self-hosted collector for @visdenda/agent-watch.
 *
 * Node 18+ ESM, zero dependencies. Implements the three probe endpoints:
 *
 *   POST /v1/probe        one event   -> 204
 *   POST /v1/probe/batch  events[1..50] -> 204
 *   POST /v1/probe/check  { site }    -> 200 success envelope or 404
 *
 * plus GET /health, GET /api/events (normalized JSON rows) and GET / (an HTML
 * detail table). Events are appended to a JSONL file and kept in memory for the
 * table.
 *
 * This is a reference implementation, not production verification: it does not
 * check IP ranges, reverse DNS or Web Bot Auth, it has no retention policy, and
 * the only access control is the optional shared token. See README.md.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 4319;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_BATCH_EVENTS = 50;
const MAX_UA_CHARS = 512;
const MAX_PATH_CHARS = 512;
/** Unknown user agents are their own label; keep table rows readable. */
const RAW_AGENT_CHARS = 48;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === "string" && value.trim() !== "";
const clamp = (value, max) => (value.length > max ? value.slice(0, max) : value);

const statusOf = (value) =>
  Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;

const negOf = (value) => (value === "html" || value === "markdown" ? value : null);

const fallbackAgent = (ua) =>
  ua.length > RAW_AGENT_CHARS ? `${ua.slice(0, RAW_AGENT_CHARS)}…` : ua;

/**
 * Match against the documented `userAgents` substrings when the installed
 * ai-crawler-directory version does not ship `matchCrawlerEntry` yet.
 */
const matchDirectoryEntry = (ua, entries) => {
  const haystack = ua.toLowerCase();
  let best = null;
  let bestLength = 0;
  for (const entry of entries) {
    if (!isObject(entry) || entry.kind !== "http-ua" || typeof entry.agent !== "string") continue;
    const tokens = [entry.agent, ...(Array.isArray(entry.userAgents) ? entry.userAgents : [])];
    for (const token of tokens) {
      if (typeof token !== "string" || token.length === 0 || token.length <= bestLength) continue;
      if (haystack.includes(token.toLowerCase())) {
        best = entry;
        bestLength = token.length;
      }
    }
  }
  return best;
};

let matcherPromise;

const loadCrawlerMatcher = () => {
  if (!matcherPromise) {
    matcherPromise = (async () => {
      try {
        // @vite-ignore keeps this a runtime import under Vitest/bundlers, so a
        // missing optional dependency falls through to the raw-UA path.
        const directory = await import(/* @vite-ignore */ "@visdenda/ai-crawler-directory");
        if (typeof directory.matchCrawlerEntry === "function") {
          return (ua) => directory.matchCrawlerEntry(ua);
        }
        if (Array.isArray(directory.CRAWLER_DIRECTORY)) {
          return (ua) => matchDirectoryEntry(ua, directory.CRAWLER_DIRECTORY);
        }
      } catch {
        // Optional dependency: without it every event keeps its raw UA.
      }
      return () => null;
    })();
  }
  return matcherPromise;
};

const identifyCrawler = async (ua) => {
  const matcher = await loadCrawlerMatcher();
  try {
    const entry = await matcher(ua);
    if (isObject(entry) && isNonEmptyString(entry.agent)) {
      return {
        agent: entry.agent,
        category: isNonEmptyString(entry.category) ? entry.category : "unknown",
      };
    }
  } catch {
    // A broken directory build must never drop a probe.
  }
  return null;
};

const normalizeEvent = async (event, site, receivedAt) => {
  const ua = clamp(event.ua, MAX_UA_CHARS);
  const identified = await identifyCrawler(ua);
  return {
    receivedAt,
    day: receivedAt.slice(0, 10),
    site,
    ua,
    agent: identified ? identified.agent : fallbackAgent(ua),
    category: identified ? identified.category : "unknown",
    path: isNonEmptyString(event.path) ? clamp(event.path.trim(), MAX_PATH_CHARS) : "/",
    status: statusOf(event.status),
    neg: negOf(event.neg),
  };
};

const storedRowOf = (value) => {
  if (!isObject(value) || typeof value.receivedAt !== "string") return null;
  if (typeof value.agent !== "string" || typeof value.category !== "string") return null;
  if (typeof value.path !== "string") return null;
  return {
    receivedAt: value.receivedAt,
    day: typeof value.day === "string" ? value.day : value.receivedAt.slice(0, 10),
    site: typeof value.site === "string" ? value.site : "",
    ua: typeof value.ua === "string" ? value.ua : "",
    agent: value.agent,
    category: value.category,
    path: value.path,
    status: statusOf(value.status),
    neg: negOf(value.neg),
  };
};

/** Load JSONL at startup; malformed lines are ignored, not fatal. */
const readRows = (file) => {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    throw error;
  }
  const rows = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const row = storedRowOf(parsed);
    if (row) rows.push(row);
  }
  return rows;
};

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });

const renderPage = ({ aggregate, totals, file, tokenConfigured }) => {
  const grouped = [...aggregate.values()].sort(
    (left, right) =>
      right.hits - left.hits ||
      right.day.localeCompare(left.day) ||
      left.agent.localeCompare(right.agent) ||
      left.category.localeCompare(right.category) ||
      left.path.localeCompare(right.path) ||
      String(left.status ?? "").localeCompare(String(right.status ?? "")),
  );

  const rowsHtml =
    grouped.length === 0
      ? '<tr><td colspan="7" class="empty">No events yet. POST one probe to get started.</td></tr>'
      : grouped
          .map(
            (row) => `<tr>
        <td>${escapeHtml(row.day)}</td>
        <td>${escapeHtml(row.agent)}</td>
        <td>${escapeHtml(row.category)}</td>
        <td class="path"><code>${escapeHtml(row.path)}</code></td>
        <td class="status">${row.status === null ? "unknown" : escapeHtml(row.status)}</td>
        <td class="num">${escapeHtml(row.hits)}</td>
        <td class="last-seen"><time datetime="${escapeHtml(row.lastSeen)}">${escapeHtml(row.lastSeen)}</time></td>
      </tr>`,
          )
          .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>agent-watch collector</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 2rem 1.25rem;
    background: Canvas;
    color: CanvasText;
    font: 15px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  main { max-width: 72rem; margin: 0 auto; }
  h1 { margin: 0 0 0.25rem; font-size: 1.5rem; }
  .note { margin: 0 0 1.5rem; opacity: 0.75; }
  .summary { display: flex; flex-wrap: wrap; gap: 1.5rem; margin: 0 0 1rem; }
  .summary div { min-width: 7rem; }
  .summary dt { font-size: 0.75rem; letter-spacing: 0.04em; text-transform: uppercase; opacity: 0.7; }
  .summary dd { margin: 0.15rem 0 0; font-size: 1.6rem; font-variant-numeric: tabular-nums; }
  .meta { margin: 0 0 1rem; font-size: 0.85rem; opacity: 0.8; overflow-wrap: anywhere; }
  .table-wrap { overflow-x: auto; border: 1px solid color-mix(in srgb, CanvasText 18%, transparent); border-radius: 0.5rem; }
  table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
  th, td { padding: 0.55rem 0.7rem; text-align: left; border-bottom: 1px solid color-mix(in srgb, CanvasText 12%, transparent); vertical-align: top; }
  th { position: sticky; top: 0; background: Canvas; font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.03em; }
  tbody tr:last-child td { border-bottom: 0; }
  .path { max-width: 32rem; overflow-wrap: anywhere; }
  .num, .status { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .num { text-align: right; }
  .last-seen { white-space: nowrap; font-size: 0.82rem; opacity: 0.8; }
  .empty { padding: 2rem; text-align: center; opacity: 0.7; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.88em; }
</style>
</head>
<body>
<main>
  <h1>agent-watch collector</h1>
  <p class="note">Reference collector — no IP/rDNS/Web Bot Auth verification and no retention.</p>
  <dl class="summary">
    <div><dt>Total hits</dt><dd>${escapeHtml(totals.hits)}</dd></div>
    <div><dt>404 demand</dt><dd>${escapeHtml(totals.notFound)}</dd></div>
    <div><dt>403 demand</dt><dd>${escapeHtml(totals.forbidden)}</dd></div>
    <div><dt>5xx responses</dt><dd>${escapeHtml(totals.serverErrors)}</dd></div>
  </dl>
  <p class="meta">
    JSONL: <code>${escapeHtml(file)}</code> ·
    token check: ${tokenConfigured ? "enabled" : "disabled"} ·
    <a href="/api/events">JSON rows</a>
  </p>
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th scope="col">Day</th>
          <th scope="col">Agent</th>
          <th scope="col">Category</th>
          <th scope="col">Path</th>
          <th scope="col">Status</th>
          <th scope="col">Hits</th>
          <th scope="col">Last seen</th>
        </tr>
      </thead>
      <tbody>
${rowsHtml}
      </tbody>
    </table>
  </div>
</main>
</body>
</html>
`;
};

const writeResponse = (response, status, headers, body) => {
  response.writeHead(status, { "cache-control": "no-store", ...headers });
  response.end(body);
};

const sendJson = (response, status, value) =>
  writeResponse(
    response,
    status,
    { "content-type": "application/json; charset=utf-8" },
    JSON.stringify(value),
  );

const sendText = (response, status, body) =>
  writeResponse(response, status, { "content-type": "text/plain; charset=utf-8" }, body);

const sendHtml = (response, status, body) =>
  writeResponse(
    response,
    status,
    {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'",
      "x-content-type-options": "nosniff",
    },
    body,
  );

const sendNoContent = (response) => {
  response.writeHead(204, { "cache-control": "no-store" });
  response.end();
};

const errorBody = (code, message) => ({ error: { code, message } });

const readBody = (request) =>
  new Promise((resolvePromise, rejectPromise) => {
    const declared = Number(request.headers["content-length"]);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      request.resume();
      resolvePromise({ tooLarge: true });
      return;
    }

    const chunks = [];
    let size = 0;
    let tooLarge = false;

    request.on("data", (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () =>
      resolvePromise(
        tooLarge ? { tooLarge: true } : { text: Buffer.concat(chunks).toString("utf8") },
      ),
    );
    request.on("error", rejectPromise);
  });

const formatHost = (host) => (host.includes(":") && !host.startsWith("[") ? `[${host}]` : host);

/**
 * Start the collector.
 *
 * @param {object} [options]
 * @param {string} [options.host] Bind address, loopback by default.
 * @param {number} [options.port] Port; use 0 to let the OS pick one.
 * @param {string} [options.file] JSONL path, resolved against the working directory.
 * @param {string} [options.token] Optional shared token enforced by all three probe routes.
 * @returns {{ url: string, ready: Promise<string>, close: () => Promise<void> }}
 */
export const createCollector = ({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  file = "events.jsonl",
  token,
} = {}) => {
  if (typeof host !== "string" || host.trim() === "") {
    throw new TypeError("host must be a non-empty string");
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError("port must be an integer between 0 and 65535");
  }
  if (typeof file !== "string" || file.trim() === "") {
    throw new TypeError("file must be a non-empty path");
  }

  const jsonlFile = resolve(file);
  const expectedToken = isNonEmptyString(token) ? token.trim() : null;
  mkdirSync(dirname(jsonlFile), { recursive: true });

  const rows = [];
  const aggregate = new Map();
  const totals = { hits: 0, notFound: 0, forbidden: 0, serverErrors: 0 };

  const addRow = (row, persist) => {
    if (persist) appendFileSync(jsonlFile, `${JSON.stringify(row)}\n`);
    rows.push(row);

    const key = JSON.stringify([row.day, row.agent, row.category, row.path, row.status]);
    const existing = aggregate.get(key);
    if (existing) {
      existing.hits += 1;
      if (row.receivedAt > existing.lastSeen) existing.lastSeen = row.receivedAt;
    } else {
      aggregate.set(key, {
        day: row.day,
        agent: row.agent,
        category: row.category,
        path: row.path,
        status: row.status,
        hits: 1,
        lastSeen: row.receivedAt,
      });
    }

    totals.hits += 1;
    if (row.status === 404) totals.notFound += 1;
    if (row.status === 403) totals.forbidden += 1;
    if (typeof row.status === "number" && row.status >= 500) totals.serverErrors += 1;
  };

  for (const row of readRows(jsonlFile)) addRow(row, false);

  const readJson = async (request, response) => {
    const body = await readBody(request);
    if (body.tooLarge) {
      sendJson(response, 413, errorBody("PAYLOAD_TOO_LARGE", "Body exceeds 64 KiB"));
      return { ok: false };
    }
    try {
      return { ok: true, value: JSON.parse(body.text) };
    } catch {
      sendJson(response, 400, errorBody("INVALID_JSON", "Request body must be valid JSON"));
      return { ok: false };
    }
  };

  const handleRequest = async (request, response) => {
    const method = request.method ?? "GET";
    const pathname = new URL(request.url ?? "/", "http://collector.local").pathname;

    if (method === "GET" && pathname === "/health") {
      sendText(response, 200, "ok\n");
      return;
    }
    if (method === "GET" && pathname === "/api/events") {
      sendJson(response, 200, rows);
      return;
    }
    if (method === "GET" && pathname === "/") {
      sendHtml(
        response,
        200,
        renderPage({
          aggregate,
          totals,
          file: jsonlFile,
          tokenConfigured: expectedToken !== null,
        }),
      );
      return;
    }

    if (method === "POST" && pathname === "/v1/probe") {
      const parsed = await readJson(request, response);
      if (!parsed.ok) return;
      const event = parsed.value;
      if (!isObject(event) || !isNonEmptyString(event.site) || !isNonEmptyString(event.ua)) {
        sendJson(response, 400, errorBody("INVALID_EVENT", "site and ua are required"));
        return;
      }
      if (expectedToken !== null && event.site.trim() !== expectedToken) {
        // Hosted protocol: a write with an unknown token is accepted and
        // dropped, never distinguished from a stored event.
        sendNoContent(response);
        return;
      }
      const row = await normalizeEvent(event, event.site.trim(), new Date().toISOString());
      addRow(row, true);
      sendNoContent(response);
      return;
    }

    if (method === "POST" && pathname === "/v1/probe/batch") {
      const parsed = await readJson(request, response);
      if (!parsed.ok) return;
      const payload = parsed.value;
      if (!isObject(payload) || !isNonEmptyString(payload.site) || !Array.isArray(payload.events)) {
        sendJson(response, 400, errorBody("INVALID_BATCH", "site and events are required"));
        return;
      }
      if (payload.events.length < 1 || payload.events.length > MAX_BATCH_EVENTS) {
        sendJson(response, 400, errorBody("INVALID_BATCH", "events must contain 1-50 items"));
        return;
      }
      if (!payload.events.every((event) => isObject(event) && isNonEmptyString(event.ua))) {
        sendJson(response, 400, errorBody("INVALID_BATCH", "every event needs a non-empty ua"));
        return;
      }
      if (expectedToken !== null && payload.site.trim() !== expectedToken) {
        sendNoContent(response);
        return;
      }

      const site = payload.site.trim();
      const receivedAt = new Date().toISOString();
      const normalized = [];
      for (const event of payload.events) {
        normalized.push(await normalizeEvent(event, site, receivedAt));
      }
      for (const row of normalized) addRow(row, true);
      sendNoContent(response);
      return;
    }

    if (method === "POST" && pathname === "/v1/probe/check") {
      const parsed = await readJson(request, response);
      if (!parsed.ok) return;
      const payload = parsed.value;
      if (!isObject(payload) || !isNonEmptyString(payload.site)) {
        sendJson(response, 400, errorBody("INVALID_CHECK", "site is required"));
        return;
      }
      if (expectedToken !== null && payload.site.trim() !== expectedToken) {
        sendJson(response, 404, errorBody("NOT_FOUND", "Not found"));
        return;
      }
      sendJson(response, 200, { code: "OK", message: "Success", data: { valid: true } });
      return;
    }

    sendJson(response, 404, errorBody("NOT_FOUND", "Not found"));
  };

  let listening = false;
  let currentUrl = `http://${formatHost(host)}:${port}`;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolvePromise, rejectPromise) => {
    resolveReady = resolvePromise;
    rejectReady = rejectPromise;
  });

  const server = createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
      console.error("[agent-watch collector] request failed:", error);
      if (response.headersSent) {
        response.destroy();
      } else {
        sendJson(response, 500, errorBody("INTERNAL_ERROR", "Collector request failed"));
      }
    });
  });

  server.on("error", (error) => {
    if (!listening) {
      rejectReady(error);
      return;
    }
    console.error("[agent-watch collector] server error:", error);
  });

  server.listen(port, host, () => {
    listening = true;
    const address = server.address();
    const actualPort = address && typeof address === "object" ? address.port : port;
    currentUrl = `http://${formatHost(host)}:${actualPort}`;
    resolveReady(currentUrl);
  });

  let closing = null;
  const close = () => {
    if (closing) return closing;
    closing = new Promise((resolvePromise, rejectPromise) => {
      server.close((error) => {
        if (error && error.code !== "ERR_SERVER_NOT_RUNNING") rejectPromise(error);
        else resolvePromise();
      });
      if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    });
    return closing;
  };

  return {
    get url() {
      return currentUrl;
    },
    ready,
    close,
  };
};

const startedDirectly = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return pathToFileURL(resolve(entry)).href === import.meta.url;
  } catch {
    return false;
  }
})();

if (startedDirectly) {
  const collector = createCollector({ token: process.env.AGENT_WATCH_TOKEN });
  collector.ready
    .then((url) => {
      console.log(`agent-watch self-hosted collector: ${url}`);
      console.log(`  table:  ${url}/`);
      console.log(`  health: ${url}/health`);
      console.log(`  events: ${url}/api/events`);
    })
    .catch((error) => {
      console.error("[agent-watch collector] failed to start:", error);
      process.exitCode = 1;
    });

  const shutdown = () => {
    collector.close().catch(() => {});
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
