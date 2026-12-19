/**
 * 帮助文本是手写的元数据（八个命令，不值得引入帮助生成器）。
 * 约束与 Vercel/clig.dev 对齐：stdout、退出 0、不联网、不认证、不提示、不写文件；
 * 每个命令 1–3 个可运行例子；链接到网页文档。
 */

declare const __AGENT_WATCH_VERSION__: string | undefined;

export const CLI_VERSION =
  typeof __AGENT_WATCH_VERSION__ === "string" ? __AGENT_WATCH_VERSION__ : "0.0.0-dev";

const DOCS_URL = "https://visdenda.com/docs/probe-cli";

const ROOT_HELP = `agent-watch <command> [options]

Install, verify and mock the Visdenda crawler probe, and read crawler reports.

Commands:
  init [dir]        Detect the framework, write the probe wiring, print the token step
  detect [dir]      Detect framework, content conventions and wiring as a ProjectProfile
  check             Verify a site token against the collector
  doctor            Check project wiring, the token, the collector and probe delivery
  ci                Non-interactive doctor for CI (--url, --token and --endpoint required)
  mock              Run a loopback collector and print the reports it receives
  report            Summarize AI crawler traffic for one site (read API key)
  explain <path>    Explain one URL's crawler hits and demand rows (read API key)
  help [command]    Show root help or one command's help

Options:
  -h, --help     Show help (works at any depth)
  -v, --version  Print the version
      --json     Machine-readable output
      --verbose  Print detection evidence, the resolved endpoint/host, per-row report tables
                 or raw mock payloads to stderr

Read access:
  report and explain read your account data, so they need a read API key
  (VISDENDA_API_KEY or --api-key) and a site id (VISDENDA_SITE or --site).
  The site token used by init/check/doctor/ci/mock is write-only and cannot read reports.

Verification:
  doctor --verify sends one GET to --url and then polls the collector's
  GET /api/events for the event. Hosted collectors (https://visdenda.com) have no
  read-back, so --verify needs a self-hosted collector; ci is the non-interactive
  form for pipelines.

Examples:
  npx @visdenda/agent-watch init
  npx @visdenda/agent-watch detect --json
  npx @visdenda/agent-watch check --token vdc_...
  npx @visdenda/agent-watch doctor --token vdc_...
  npx @visdenda/agent-watch mock --port 4319
  npx @visdenda/agent-watch report --api-key sk_... --site <site-id>

Run "agent-watch <command> --help" for command options.
Docs: ${DOCS_URL}
`;

const INIT_HELP = `agent-watch init [dir] [options]

Detect the project's request shape, write the probe wiring, and print what still
needs a human (the site token and, for some frameworks, one import line).

Options:
      --framework <name>  Override detection: workers, next, astro, sveltekit, nuxt,
                          react-router, hono, express, fastify, koa, bun, deno, vite, manual
      --cwd <dir>         Project directory (default: current directory)
      --endpoint <url>    Point the generated wiring at a self-hosted collector
                          (default: the hosted collector)
  -y, --yes               Write without asking; required when stdin is not a TTY
      --dry-run           Show the plan and generated files without writing
      --force             Overwrite an existing file that has no agent-watch markers
      --verify            After writing, run the doctor checks (needs VISDENDA_TOKEN)
      --json              Print the plan as one JSON document (no prompts; --yes to write)
      --verbose           Print detection evidence to stderr

Behavior:
  - Existing files are never edited unless they contain "// agent-watch:start".
  - A missing framework produces a manual plan; it does not guess.
  - The token is never written to source. Worker projects get a secret command.
  - Generated helpers read VISDENDA_TOKEN from the environment; the placeholder is a fallback.
  - Your own Worker entry (wrangler "main") wins over framework middleware.
  - --verify checks wiring, the token and the collector; it does not send a test request.

Examples:
  npx @visdenda/agent-watch init
  npx @visdenda/agent-watch init --dry-run
  npx @visdenda/agent-watch init --framework next --yes
  VISDENDA_TOKEN=vdc_... npx @visdenda/agent-watch init --verify

Docs: ${DOCS_URL}#probe-cli-init
`;

const DETECT_HELP = `agent-watch detect [dir] [options]

Detect a project's framework, router, entry, package manager, content conventions
and agent-watch wiring, and print the canonical ProjectProfile. Read-only: no files
are written and no network requests are made.

Options:
      --cwd <dir>         Project directory (default: current directory)
      --framework <name>  Override detected framework: workers, next, astro, sveltekit, nuxt,
                          react-router, hono, express, fastify, koa, bun, deno, vite, manual
      --json              Print one JSON document matching projectProfileSchema
      --verbose           Print the root and detection reasons to stderr

Exit codes:
  0  detection succeeded
  2  usage error or directory not found

Examples:
  npx @visdenda/agent-watch detect
  npx @visdenda/agent-watch detect --json
  npx @visdenda/agent-watch detect ./app --framework next --json

Docs: ${DOCS_URL}#probe-cli-detect
`;

const DOCTOR_HELP = `agent-watch doctor [options]

Check that the project is wired, that the site token is accepted, and that the
collector is reachable. With --verify, also send one GET to --url and poll the
collector's GET /api/events until the event arrives.

Options:
      --cwd <dir>         Project directory (default: current directory)
      --token <token>     Site token (default: VISDENDA_TOKEN)
      --endpoint <url>    Collector origin (default: VISDENDA_ENDPOINT or https://visdenda.com)
      --verify            Verify a real delivery (requires --url and a self-hosted collector)
      --url <url>         Page to GET when --verify is set
      --ua <ua>           User-Agent for the verification GET (default: GPTBot/1.1)
      --timeout <ms>      Probe and delivery timeout, 50–30000
                          (default: 2000 probe, 10000 delivery)
      --json              Print one JSON document { "ok": true, "checks": [...] }
      --verbose           Print the project root and endpoint to stderr (never the token)

Exit codes:
  0  every check passed
  1  a check failed (wiring, token rejected, or delivery not observed)
  2  usage error, missing token/url, or an invalid endpoint
  3  the collector was unreachable

Read-back:
  Hosted collectors (https://visdenda.com) have no GET /api/events, so --verify
  reports "unverifiable" and exits 1. Use a self-hosted collector with the
  reference collector's /api/events endpoint to verify delivery.

Examples:
  VISDENDA_TOKEN=vdc_... npx @visdenda/agent-watch doctor
  VISDENDA_TOKEN=vdc_... npx @visdenda/agent-watch doctor --verify --url https://example.com/
  npx @visdenda/agent-watch doctor --token vdc_... --endpoint http://127.0.0.1:4319 --json

Docs: ${DOCS_URL}#probe-cli-doctor
`;

const CI_HELP = `agent-watch ci --url <url> --token <token> --endpoint <url> [options]

Non-interactive delivery check for CI: the same checks and exit codes as
\`doctor --verify\`, with --verify always on. All three flags are required; the
token and endpoint are not read from the environment, so a missing secret fails
in the pipeline instead of silently falling back to the hosted collector.

Options:
      --url <url>         Page to GET (required)
      --token <token>     Site token (required)
      --endpoint <url>    Self-hosted collector origin (required)
      --cwd <dir>         Project directory (default: current directory)
      --ua <ua>           User-Agent for the verification GET (default: GPTBot/1.1)
      --timeout <ms>      Probe and delivery timeout, 50–30000
                          (default: 2000 probe, 10000 delivery)
      --json              Print one JSON document { "ok": true, "checks": [...] }
      --verbose           Print the project root and endpoint to stderr (never the token)

Exit codes:
  0  every check passed
  1  a check failed (wiring, token rejected, or delivery not observed)
  2  usage error, missing url/token/endpoint, or an invalid endpoint
  3  the collector was unreachable

Read-back:
  ci needs a self-hosted collector with GET /api/events. The hosted collector has
  no read-back, so a hosted --endpoint reports "unverifiable" and exits 1.

Examples:
  npx @visdenda/agent-watch ci --url https://example.com/ --token vdc_... --endpoint https://collector.example.com --json
  npx @visdenda/agent-watch ci --url http://localhost:3000/ --token vdc_... --endpoint http://127.0.0.1:4319

Docs: ${DOCS_URL}#probe-cli-ci
`;

const CHECK_HELP = `agent-watch check [options]

Verify a site token with POST /v1/probe/check. The endpoint answers 200 when the
token is valid and the site is verified, 404 when either is not.

Options:
      --token <token>     Site token (default: VISDENDA_TOKEN)
      --endpoint <url>    Collector origin (default: VISDENDA_ENDPOINT or https://visdenda.com)
      --timeout <ms>      Request timeout, 50–30000 (default: 2000)
      --json              Print { "valid": true } or { "valid": false, "reason": ... }
      --verbose           Print the resolved endpoint to stderr (never the token)

Exit codes:
  0  valid
  1  invalid token or unverified site (HTTP 404)
  2  usage error or missing token
  3  collector unreachable, timeout, or non-2xx other than 404

Examples:
  npx @visdenda/agent-watch check --token vdc_...
  VISDENDA_TOKEN=vdc_... npx @visdenda/agent-watch check --json

Docs: ${DOCS_URL}#probe-cli-check
`;

const MOCK_HELP = `agent-watch mock [options]

Run an in-memory collector on loopback. It accepts /v1/probe, /v1/probe/batch and
/v1/probe/check, prints each report, and stores nothing. Use it with \`wrangler dev\`
or \`astro dev\` where the deployed collector is not in the loop.

Options:
      --host <host>       Bind host (default: 127.0.0.1; non-loopback needs --allow-remote)
      --port <port>       Port, 0 picks a free port (default: 4319)
      --token <token>     Require this token; default accepts any non-empty site token
      --once              Exit after the first report
      --quiet             Do not print individual reports
      --json              NDJSON: {"type":"listening",...} then {"type":"event",...}
      --allow-remote      Allow a non-loopback bind (dev only; no authentication)
      --explain           Decode crawler names (needs @visdenda/ai-crawler-directory)
      --verbose           Print the host, token mode and each raw payload to stderr

Examples:
  npx @visdenda/agent-watch mock
  npx @visdenda/agent-watch mock --once --json
  npx @visdenda/agent-watch mock --port 0

Docs: ${DOCS_URL}#probe-cli-mock
`;

const REPORT_HELP = `agent-watch report [options]

Summarize what AI crawlers hit on one site over the last 7, 28 or 30 days, using
your account's read API. The Markdown report leads with up to three next actions
(fix a crawler error, unblock a crawler, create or redirect a 404 page,
improve answerability) and a compact summary; the per-row demand, top-path and
crawler tables are only printed with --verbose. Requires a read API key and a
site id: the site token used by init/check/mock is write-only and cannot read
reports.

Options:
      --api-key <key>     Read API key (default: VISDENDA_API_KEY)
      --site <id>         Site id from the dashboard URL (default: VISDENDA_SITE)
      --days <7|28|30>    Window in days (default: 7)
      --endpoint <url>    Collector origin (default: VISDENDA_ENDPOINT or https://visdenda.com)
      --with-citations    Also fetch GEO citations for the same window (fail-soft; needs GEO read scope)
      --with-referrals    Print AI referrals: referrer-observed vs claimed via utm_source
      --json              Print one JSON document (includes summary and nextActions)
      --verbose           Print the resolved endpoint and site to stderr, and include the per-row tables
                          (never the key)

Exit codes:
  0  report printed
  1  key rejected or site not found
  2  usage error, missing key, or missing site
  3  collector unreachable, timeout, or an unexpected server error

Examples:
  VISDENDA_API_KEY=sk_... VISDENDA_SITE=<site-id> npx @visdenda/agent-watch report
  npx @visdenda/agent-watch report --site <site-id> --days 28
  npx @visdenda/agent-watch report --json --with-citations
  npx @visdenda/agent-watch report --json --with-referrals

Docs: ${DOCS_URL}#probe-cli-report
`;

const EXPLAIN_HELP = `agent-watch explain <path> [options]

Explain one URL: what AI crawlers did on it and which demand rows mention it.
The path is required and must be the first positional argument; demand rows are
filtered to that path. A path with no matching demand row still exits 0 (no
signal is a valid result). Requires a read API key and a site id (see report).

Options:
      --api-key <key>     Read API key (default: VISDENDA_API_KEY)
      --site <id>         Site id from the dashboard URL (default: VISDENDA_SITE)
      --days <7|28|30>    Window in days (default: 7)
      --endpoint <url>    Collector origin (default: VISDENDA_ENDPOINT or https://visdenda.com)
      --with-citations    Also check GEO citations for this path (fail-soft)
      --json              Print one JSON document
      --verbose           Print the resolved endpoint and site to stderr (never the key)

Exit codes:
  0  explanation printed (including "no demand match")
  1  key rejected or site not found
  2  usage error, missing path, missing key, or missing site
  3  collector unreachable, timeout, or an unexpected server error

Examples:
  npx @visdenda/agent-watch explain /docs/missing --site <site-id>
  npx @visdenda/agent-watch explain /pricing --days 28 --json --with-citations

Docs: ${DOCS_URL}#probe-cli-explain
`;

export type HelpTopic =
  | "init"
  | "detect"
  | "check"
  | "doctor"
  | "ci"
  | "mock"
  | "report"
  | "explain"
  | "help";

export const helpText = (topic: HelpTopic = "help"): string => {
  if (topic === "init") return INIT_HELP;
  if (topic === "detect") return DETECT_HELP;
  if (topic === "check") return CHECK_HELP;
  if (topic === "doctor") return DOCTOR_HELP;
  if (topic === "ci") return CI_HELP;
  if (topic === "mock") return MOCK_HELP;
  if (topic === "report") return REPORT_HELP;
  if (topic === "explain") return EXPLAIN_HELP;
  return ROOT_HELP;
};

export const versionText = (json: boolean): string =>
  json ? `${JSON.stringify({ version: CLI_VERSION })}\n` : `${CLI_VERSION}\n`;
