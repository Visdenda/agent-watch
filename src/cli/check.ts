/**
 * `agent-watch check`：用一次 `POST /v1/probe/check` 区分「token 无效」与「采集端不可达」。
 *
 * 退出码是契约（见 help.ts）：0 有效 / 1 token 无效或站点未验证 / 2 用法或缺少 token /
 * 3 采集端不可达。token 永远不写进任何输出（成功、失败、verbose 都不打印）。
 */
import { checkProbe } from "../probe";
import type { CheckOptions, CliIO } from "./types";

/** 与 probe.ts 的缺省采集端一致；只用于 --verbose 展示与错误提示。 */
const DEFAULT_ENDPOINT = "https://visdenda.com";

const absoluteHttpUrl = (raw: string): URL | null => {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
};

export const runCheck = async (options: CheckOptions, io: CliIO): Promise<number> => {
  const token = (options.token ?? io.env.VISDENDA_TOKEN ?? "").trim();
  if (!token) {
    io.stderr("Missing --token or VISDENDA_TOKEN.\n");
    return 2;
  }

  // 空字符串视为未设置（shell 里 `VISDENDA_ENDPOINT=` 很常见）；非绝对 http(s) URL
  // 是用法错误，不能静默回退到线上采集端 —— 否则用户会得到「token 无效」的假结论。
  const rawEndpoint = (options.endpoint ?? io.env.VISDENDA_ENDPOINT ?? "").trim();
  const endpointUrl = rawEndpoint ? absoluteHttpUrl(rawEndpoint) : new URL(DEFAULT_ENDPOINT);
  if (endpointUrl === null) {
    io.stderr(
      `Invalid endpoint "${rawEndpoint}": expected an absolute http(s) URL (for example ${DEFAULT_ENDPOINT}).\n`,
    );
    return 2;
  }
  const endpoint = rawEndpoint || undefined;

  // 只展示 origin：不打印 query/path，更不打印 token。
  if (options.verbose) io.stderr(`endpoint: ${endpointUrl.origin}\n`);

  const result = await checkProbe({
    token,
    endpoint,
    timeoutMs: options.timeoutMs,
    fetch: io.fetch,
  });

  if (result.valid) {
    if (options.json) {
      io.stdout(`${JSON.stringify(result)}\n`);
    } else {
      io.stdout("✓ token valid — the site is verified\n");
    }
    return 0;
  }

  if (options.json) {
    io.stdout(`${JSON.stringify(result)}\n`);
  } else if (result.reason === "invalid") {
    io.stderr(
      "Token rejected (HTTP 404): the token is invalid or revoked, or the site is not verified yet.\n" +
        "Re-copy the site token from the Visdenda dashboard (Console → Crawler probe), then retry.\n",
    );
  } else {
    io.stderr(
      `Could not reach the collector at ${endpointUrl.origin} (network error, timeout, or a non-2xx response other than 404).\n` +
        "Check connectivity, or pass --endpoint <url> if you use a self-hosted collector.\n",
    );
  }
  return result.reason === "invalid" ? 1 : 3;
};
