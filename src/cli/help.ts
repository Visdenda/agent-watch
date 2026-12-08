/**
 * 帮助文本是手写的元数据（只有三个命令，不值得引入帮助生成器）。
 * 约束与 Vercel/clig.dev 对齐：stdout、退出 0、不联网、不认证、不提示、不写文件；
 * 每个命令 1–3 个可运行例子；链接到网页文档。
 */

declare const __AGENT_WATCH_VERSION__: string | undefined;

export const CLI_VERSION =
  typeof __AGENT_WATCH_VERSION__ === "string" ? __AGENT_WATCH_VERSION__ : "0.0.0-dev";

const DOCS_URL = "https://visdenda.com/docs/probe-cli";

const ROOT_HELP = `agent-watch <command> [options]

Install, verify and mock the Visdenda crawler probe.

Commands:
  init [dir]     Detect the framework, write the probe wiring, print the token step
  check          Verify a site token against the collector
  mock           Run a loopback collector and print the reports it receives
  help [command] Show root help or one command's help

Options:
  -h, --help     Show help (works at any depth)
  -v, --version  Print the version
      --json     Machine-readable output
      --verbose  Print detection evidence, the resolved endpoint/host, or raw mock payloads to stderr

Examples:
  npx @visdenda/agent-watch init
  npx @visdenda/agent-watch check --token vdc_...
  npx @visdenda/agent-watch mock --port 4319

Run "agent-watch <command> --help" for command options.
Docs: ${DOCS_URL}
`;

const INIT_HELP = `agent-watch init [dir] [options]

Detect the project's request shape, write the probe wiring, and print what still
needs a human (the site token and, for some frameworks, one import line).

Options:
      --framework <name>  Override detection: workers, next, astro, sveltekit, nuxt,
                          react-router, hono, express, fastify, koa, bun, deno, manual
      --cwd <dir>         Project directory (default: current directory)
  -y, --yes               Write without asking; required when stdin is not a TTY
      --dry-run           Show the plan and generated files without writing
      --force             Overwrite an existing file that has no agent-watch markers
      --json              Print the plan as one JSON document (no prompts; --yes to write)
      --verbose           Print detection evidence to stderr

Behavior:
  - Existing files are never edited unless they contain "// agent-watch:start".
  - A missing framework produces a manual plan; it does not guess.
  - The token is never written to source. Worker projects get a secret command.
  - Generated helpers read VISDENDA_TOKEN from the environment; the placeholder is a fallback.
  - Your own Worker entry (wrangler "main") wins over framework middleware.

Examples:
  npx @visdenda/agent-watch init
  npx @visdenda/agent-watch init --dry-run
  npx @visdenda/agent-watch init --framework next --yes

Docs: ${DOCS_URL}#probe-cli-init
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
      --verbose           Print the host, token mode and each raw payload to stderr

Examples:
  npx @visdenda/agent-watch mock
  npx @visdenda/agent-watch mock --once --json
  npx @visdenda/agent-watch mock --port 0

Docs: ${DOCS_URL}#probe-cli-mock
`;

export type HelpTopic = "init" | "check" | "mock" | "help";

export const helpText = (topic: HelpTopic = "help"): string => {
  if (topic === "init") return INIT_HELP;
  if (topic === "check") return CHECK_HELP;
  if (topic === "mock") return MOCK_HELP;
  return ROOT_HELP;
};

export const versionText = (json: boolean): string =>
  json ? `${JSON.stringify({ version: CLI_VERSION })}\n` : `${CLI_VERSION}\n`;
