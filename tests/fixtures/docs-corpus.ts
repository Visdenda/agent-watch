/**
 * Golden-set 评测语料（agent-search 检索质量门禁）。
 *
 * 生成方式（2026-11-28，一次性，勿手工编辑）：对线上 15 个 /docs/** 页的
 * text/markdown 输出用仓库真 chunker（chunkDocsText，512-token 切分）切块，
 * 取每页首 2 块 + 中部 1 块、每块截 450 字符。内容即管线真实摄入形态
 * （含 .md 面的搜索控件噪声——那是真实语料的缺陷，评测如实覆盖）。
 * 重新生成：抓线上 .md → chunkDocsText → 覆盖本文件。
 */
export type DocCorpusPage = {
  slug: string;
  url: string;
  chunks: string[];
};

export const DOC_CORPUS_FIXTURE: DocCorpusPage[] = [
  {
    slug: "quickstart",
    url: "https://visdenda.com/docs/quickstart",
    chunks: [
      'Rank findings, then verify a fix\n\n---\ntitle: Quickstart \u00b7 Visdenda\ndescription: "Visdenda quickstart: create a site, verify ownership, run the first audit, rank the findings and verify a fix in six copy-paste steps, with the exact request and response."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# Run the whole flow in six steps\n\nCreate a site \u2192 verify ownership \u2192 run audits \u2192 rank the findings \u2192 fix \u2192 verify with a re-audit and outcome',
      '```\n\n4. 4\n\nVerified sites only \u2014 unverified sites get SITE_NOT_VERIFIED and no job is created.\n\n```\ncurl -s -X POST "$API_BASE/v1/ai/sites/:id/audits" \\\n  -H "Authorization: Bearer $SEO_WATCH_KEY"\n```\n\n5. 5\n\nCall A2A / MCP with the same key\n\nThe opportunities read returns the ranking the server computed (score and severity per row); read the top row and fix that. After the change, effect-verify compares the change month with the prior month\'s arc',
    ],
  },
  {
    slug: "mcp",
    url: "https://visdenda.com/docs/mcp",
    chunks: [
      'Connect a client\n\n---\ntitle: MCP \u00b7 Visdenda\ndescription: "Visdenda MCP server: connect a client, call 39 account-scoped MCP tools read-only by default, and read structured results with a scoped API key that you can revoke."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# Plug an agent in\n\nOne stateless endpoint, 39 tools: 25 read-only, 14 write or paid \u2014 4 site-changing writes, 4 paid research calls and 5 site-registration writes need conf',
      "Connect a client\n\n**API key:** create one in the console and send it as a Bearer header. Use `audits:write` only when you want the write tools. Native Streamable HTTP clients use the URL directly; desktop clients that only speak stdio go through `mcp-remote`. The [MCP landing page](https://visdenda.com/mcp) lists the supported clients \u2014 paste the config for yours below, or copy this page into your assistant and let it do the wiring.\n\n```\nclaude m",
      "| get_competitor | sites:read | \u2014 | Competitor tracking. view=brief \\| changes \\| feed \\| gaps \\| rank \\| discovery. |\n| get_ai_visibility | audit:read | \u2014 | AI visibility. \n\nTools\n\nview=traffic (crawler and referral activity) \\| aio (AI Overview presence and citations). |\n| get_links | audit:read | \u2014 | Internal links from the latest crawl. view=page (inlinks/outlinks for one URL) \\| anchor (who uses an anchor text). |\n| check_url | audit:read |",
    ],
  },
  {
    slug: "authentication",
    url: "https://visdenda.com/docs/authentication",
    chunks: [
      'Scope by site, not by creation\n\n---\ntitle: Authentication \u00b7 Visdenda\ndescription: "Visdenda authentication: Bearer keys, the scope matrix, the admin versus self-serve split, and copy-paste prompts that let AI agents call the API safely."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# One key, three surfaces\n\nBearer keys with scopes drive REST, A2A, and MCP. Console keys choose Read-only or Read + write, and either all sites or a selected',
      "-\n\nScope matrix\n\nA key can reach all your sites or only the ones you select. The whitelist gates reads, audits and write tools on those sites; it does not block site creation or the GSC import flow. Radar and rule reads are global and not site-scoped. Other site ids answer 404, the same as a site that does not exist.\n\n-\n\nREST answers 401 AUTH_UNAUTHORIZED; A2A/MCP answer 401 with JSON-RPC error code -32002. Missing key and wrong scope look ident",
      "- DELETE /v1/ai/subscriptions/{id} \u2014 DELETE /v1/ai/subscriptions/{id}\n- GET /v1/ai/updates \u2014 GET /v1/ai/updates\n- GET /v1/ai/updates/impact \u2014 GET /v1/ai/updates/impact\n1. \n\nVisdenda (own sites + reads)\n\nCreate a site, verify ownership, then trigger audits.\n2. Rank before fixing: get_site_insights and get_opportunities return the server's ranking (kind, source, query, at stake); report that ranking, never invent one. Report fails with evidenceKey",
    ],
  },
  {
    slug: "api",
    url: "https://visdenda.com/docs/api",
    chunks: [
      'Endpoints\n\n---\ntitle: API reference \u00b7 Visdenda\ndescription: "Visdenda endpoint reference: every /v1/ai/* route with copy-paste curl, generated from openapi.json at build. One key drives REST, A2A and MCP, scoped per tool."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# API reference\n\nEvery /v1/ai/* endpoint, generated from /openapi.json at build. One key \u2014 admin-issued or self-served in the console \u2014 drives REST, A2A and MCP; each tool ta',
      '```\n# $API_BASE is your host, not a key. $SEO_WATCH_KEY is the only credential.\nexport API_BASE="https://<your-host>"\nexport SEO_WATCH_KEY=<YOUR_API_KEY>\n```\n\nEndpoints\n\nPaths with `{id}` need a real id \u2014 create a site first and copy it from the response.\n\nFirst call in under a minute\n\n1. Get a key \u2014 see [API key setup](https://visdenda.com/docs/authentication#api-key) (one click in the console).\n2. Export the two variables above (`$API_BASE` an',
      '| --- | --- | --- |\n| terms | array<string> | yes |\n\nResponse shape not yet registered \u2014 success is always `{ code, message, data }`; see [openapi.json](https://visdenda.com/openapi.json).\n\nSites & audits\n\n401 without a key or scope \u00b7 429 over quota \u2014 [stable error codes](https://visdenda.com/docs/errors#contract).\n\n`$API_BASE` is your host, not a key; `$SEO_WATCH_KEY` is the only credential.\n\n```\ncurl -s -X POST "$API_BASE/v1/ai/sites/{id}/keywo',
    ],
  },
  {
    slug: "errors",
    url: "https://visdenda.com/docs/errors",
    chunks: [
      'One envelope, stable codes\n\n---\ntitle: Errors \u00b7 Visdenda\ndescription: "Visdenda error contract: one response envelope, 28 stable codes with HTTP mapping, when each one triggers, and the fix to apply before retrying the request."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# Errors, decoded\n\nEvery failure uses { error: { code, message }, requestId? }. 28 stable codes, each with its HTTP mapping, trigger and fix.\n\nSuccess is always `200` (',
      "Failure situations, their HTTP status, and the stable error code returned.\n\nOne envelope, stable codes\n\n| Situation | HTTP | Stable code |\n| --- | --- | --- |\n| Missing, revoked, or expired key \u2014 and insufficient scope (never distinguished); A2A/MCP answer JSON-RPC -32002 Send a valid Bearer key that includes the endpoint's scope. | 401 | AUTH_UNAUTHORIZED |\n| Request body, query, or path fails schema validation Fix the body, query or path to ma",
      "403 SITE_NOT_VERIFIED\n\nVerify ownership, then retry the audit.\n\n-\n\nCapability not covered by the current plan\n\n403 FEATURE_DISABLED\n\nUpgrade the plan or use an endpoint the current plan covers.\n\nOne envelope, stable codes\n\n-\n\nResource does not exist or is not owned by the caller\n\n404 NOT_FOUND\n\nCheck the id and that the resource belongs to your account.\n\n-\n\nDuplicate or conflicting state (e.g. a 6th key, duplicate site)\n\n409 CONFLICT\n\nRevoke an",
    ],
  },
  {
    slug: "webhooks",
    url: "https://visdenda.com/docs/webhooks",
    chunks: [
      'Verify the signature\n\n---\ntitle: Webhooks guide \u00b7 Visdenda\ndescription: "Visdenda webhooks guide: subscribe to outbound events, verify HMAC signatures, handle retries and replay safely, and read the delivery log when a call fails."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# Outbound events, verified\n\nSubscribe, verify HMAC signatures, and know the retry policy. Needs the monitoring:write scope.\n\nSubscribe, verify with HMAC, and know t',
      '```\nimport { createHmac, timingSafeEqual } from "node:crypto";\n\nExpect retries, then DLQ\n\nconst [t, v1] = signatureHeader.replace(/^t=/, "").split(",v1=");\nconst expected = createHmac("sha256", secret)\n  .update(`${t}.${eventHeader}.${rawBody}`)\n  .digest("hex");\n\nconst fresh = Math.abs(Date.now() / 1000 - Number(t)) <= 300;\nconst ok = fresh && timingSafeEqual(Buffer.from(expected), Buffer.from(v1));\n```\n\n3. 3\n\nSubscriptions belong to the key th',
    ],
  },
  {
    slug: "verify-site",
    url: "https://visdenda.com/docs/verify-site",
    chunks: [
      'Ask for the check, read the result\n\n---\ntitle: Verify site ownership \u00b7 Visdenda\ndescription: "Visdenda ownership verification: three proofs \u2014 DNS TXT, well-known file and homepage meta \u2014 checked against the site\'s own token, with clear failure reasons."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# Prove you own the site, three ways\n\nProve ownership with the token your site was issued: put it in DNS, a well-known file, or a homepage meta',
      '# file \u2014 https://example.com/.well-known/seo-watch.txt containing:\nseowatch-site-verification=<token>\n# meta \u2014 on the homepage:\n<meta name="seo-watch-verification" content="<token>">\n```\n\n3. 3\n\nAsk for the check, read the result\n\nThe check is a live probe: DNS via DoH, the file over HTTPS, or the homepage HTML. It runs inside the request and returns the final state \u2014 verified, or failed with a reason (record missing, file unreachable, tag absent)',
    ],
  },
  {
    slug: "keywords",
    url: "https://visdenda.com/docs/keywords",
    chunks: [
      'Track terms on your site\n\n---\ntitle: Keywords guide \u00b7 Visdenda\ndescription: "Visdenda keywords guide: add tracked terms, estimate enrichment cost before you spend it, and enrich with search volume and difficulty when the data helps."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# Track, estimate, enrich\n\nTrack terms, preview enrichment cost before spending, enrich with volume and difficulty.\n\nYou do not need a full SEO suite to find the t',
      'Always estimate before enriching. Needs the `keywords:write` scope \u2014 the [authentication guide](https://visdenda.com/docs/authentication) maps scopes to presets.\n\n1. 1\n\nIs there a free keyword research tool?\n\nOnly tracked terms can be enriched \u2014 anything else is reported as skipped.\n\n```\ncurl -s -X POST "$API_BASE/v1/ai/sites/:id/keywords" -H "Authorization: Bearer $SEO_WATCH_KEY" \\\n  -H \'Content-Type: application/json\' \\\n  -d \'{"terms":["exampl',
    ],
  },
  {
    slug: "competitors",
    url: "https://visdenda.com/docs/competitors",
    chunks: [
      'Add a competitor target\n\n---\ntitle: Competitor monitoring guide \u00b7 Visdenda\ndescription: "Visdenda competitor monitoring guide: add a target, read the sitemap change ledger, mark key pages and run tracked-term SERP snapshots on your own schedule."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# Competitor monitoring: sitemap ledger, key pages, tracked terms\n\nAdd a competitor target, read the sitemap change ledger, mark up to five key pages,',
      "Console \u2192 Competitors \u2192 Overview\n\n4. 4\n\nMark up to five key pages\n\nRefresh manually between polls\n\nManual refresh queues a poll for the targets you select. Targets already checked in the last hour are skipped, so repeated clicks do not hammer the same site. Rename or remove a target from its overview; removing it also clears its snapshots.\n\nConsole \u2192 Competitors \u2192 Refresh\n\nThe ledger is a dated list of what moved between public snapshots: URLs a",
    ],
  },
  {
    slug: "first-audit",
    url: "https://visdenda.com/docs/first-audit",
    chunks: [
      'Read findings, ranked\n\n---\ntitle: First audit \u00b7 Visdenda\ndescription: "Visdenda first audit: from a verified site, merge sitemap URLs, start the run, read findings, check quota \u2014 each step with its exact acceptance envelope."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# Audit, then read the impact\n\nStart from a registered and verified site (quickstart steps 1\u20133). Merge sitemap URLs, run the audit, read findings, check quota \u2014 each with',
      'curl -s "$API_BASE/v1/ai/audit-runs/:runId/findings?limit=100" -H "Authorization: Bearer $SEO_WATCH_KEY"\ncurl -s "$API_BASE/v1/ai/sites/:id/opportunities" -H "Authorization: Bearer $SEO_WATCH_KEY"\n```\n\nCheck your quota\n\nExpect: 200 \u00b7 runs list, rule \u00d7 page verdicts, then the server-ranked list\n\n4. 4\n\nThe audit page-check pool is `auditChecks` on the account quota (`/v1/seo/me/quota`, shown on the console usage page). The key-scoped call below ret',
    ],
  },
  {
    slug: "ga4",
    url: "https://visdenda.com/docs/ga4",
    chunks: [
      'Bind a GA4 property\n\n---\ntitle: GA4 guide \u00b7 Visdenda\ndescription: "Visdenda GA4 guide: bind a property, read sessions and conversions, follow the page snapshot in the Traffic window, and diagnose clicks with no sessions."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# GA4: sessions, conversions and the 7/28/30-day page snapshot\n\nBind a property, read sessions, engagement and conversions, understand the top-20 page snapshot for the selecte',
      "Console \u2192 Search \u2192 Traffic \u2192 Tracking check\n\n4.\n\nDisconnect or rebind\n\nClicks with no sessions\n\nDisconnect clears the binding for this site. Rebinding starts from the property list again and re-runs the same checks, so a wrong property is one click away from being fixed \u2014 and one click away from being the wrong one, so read the property name.\n\nConsole \u2192 Search \u2192 Traffic \u2192 Connect \u2192 Disconnect\n\nThe page row, the opportunities table and the dossie",
    ],
  },
  {
    slug: "npm",
    url: "https://visdenda.com/docs/npm",
    chunks: [
      'Guide \u00b7 npm SDK\n\n---\ntitle: Install the crawler probe \u00b7 Visdenda\ndescription: "Visdenda npm SDK: install @visdenda/agent-watch with any package manager and wrap a fetch handler, Node server or framework hook to record AI crawler hits."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# Install the crawler probe\n\nOne npm package turns your server into a first-party crawler sensor. Pick the request shape your backend already has \u2014 a Request/Res',
      "The four request shapes a server can hand you, where each appears, and the status that can be reported.\n\nGuide \u00b7 npm SDK > Install the probe\n\n| Your server hands you | Seen in | Section | Status |\n| --- | --- | --- | --- |\n| A Request, and your code returns a Response | Workers, Bun, Deno, Vercel/Netlify Edge, Next route handlers | Fetch API runtimes | Real status, after the handler returns |\n| Node (req, res, next) | Express, Fastify, Koa, Nest",
      "The defaults work without configuration. These options change what the probe can see, or what it tells you when a report fails; two endpoints exist for operations.\n\nProbe v2 options\n\n- `trustProxy: true` \u2014 only when the site really sits behind a reverse proxy. By default the probe trusts `cf-connecting-ip` and ignores `x-forwarded-for`, because any client can send that header and poison the ASN rollup.\n- `batch: { maxEvents: 20, flushMs: 5000 }`",
    ],
  },
  {
    slug: "radar",
    url: "https://visdenda.com/docs/radar",
    chunks: [
      'Get updates: webhook, MCP, digest\n\n---\ntitle: Radar guide \u00b7 Visdenda\ndescription: "Visdenda radar guide: the public update timeline, how updates map to checks, delivery channels \u2014 webhook, MCP, digest \u2014 and how checks become audit findings."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# Ride the update radar\n\nThe radar watches Google\'s official search channels, puts confirmed ranking updates on a public timeline, and maps the actionable',
      '```\n# webhook event (monitoring:write key, see the webhooks guide)\n"events": ["audit.finished", "update.p0"]\n\nRecovering from a Google update\n\n# MCP tool (radar:read scope)\nget_radar_updates  \u2192  active-rule counts, latest update entries\n```\n\n4. 4\n\nRules with check items become audit checks. When a check fires on your site, the [next audit](https://visdenda.com/docs/first-audit) reports it as a finding linked to the check it maps to; when the con',
    ],
  },
  {
    slug: "troubleshooting",
    url: "https://visdenda.com/docs/troubleshooting",
    chunks: [
      'Webhook signature mismatch\n\n---\ntitle: Troubleshooting \u00b7 Visdenda\ndescription: "Visdenda troubleshooting: 8 common symptoms with their likely cause, how to confirm each one, and the fix that clears it \u2014 plus where to look in the console."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# Fix it from the symptom\n\n8 symptoms, each with cause and fix. Codes link to the stable table.\n\n8 symptoms, each with cause and fix. Error codes link to the',
      "-\n\nCause: Wrong secret, or the body was re-serialized before verifying.\n\nOpenCode drops my static Authorization header\n\nFix: Verify the raw bytes, not the parsed object: v1 = HMAC-SHA256(secret, `${t}.${event}.${rawBody}`), where t comes from X-Seo-Watch-Signature (t=...,v1=...), event from X-Seo-Watch-Event, and rawBody is the unparsed body. Also reject deliveries whose timestamp is more than 300 seconds off \u2014 a stale signature is a mismatch ev",
    ],
  },
  {
    slug: "gsc",
    url: "https://visdenda.com/docs/gsc",
    chunks: [
      'Read the traffic data\n\n---\ntitle: "Google Search Console guide: connect, audit and fix indexing \u00b7 Visdenda"\ndescription: "Visdenda Google Search Console guide: connect with Google, bind a property, audit indexing and sitemaps, and fix the errors that keep pages out of the index."\nimage: https://visdenda.com/opengraph-image.png\n---\n\n# Google Search Console guide: connect, audit and fix indexing\n\nConnect with Google, bind a property you control, au',
      "Console \u2192 Search Console \u2192 pick property \u2192 Bind\n\n3. 3\n\nCommon Search Console errors\n\nBound properties feed the traffic views: overview with month-over-month deltas, query and page breakdowns, devices and appearances. Console reads are not plan-gated: recent days and archived months are both available on every plan, and reading them does not cost API quota. The paid-only limit applies to agents \u2014 an MCP or A2A GSC live read outside the archive re",
    ],
  },
];
