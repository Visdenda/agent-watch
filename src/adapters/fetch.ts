import {
  createAgentWatch,
  type AgentWatchConfig,
  type FetchHandler,
  type MissingTokenBehavior,
  type TokenResolver,
} from "../probe";

/**
 * `/workers` 的配置：token 可以是字面量，也可以是按请求读取 env 的解析器。
 * Worker 的绑定只在每次调用时存在，所以推荐 `token: (env: Env) => env.VISDENDA_TOKEN`；
 * 包装器按解析出的 token 缓存实例（轮换时自然切换），不需要用户自己写隔离级缓存。
 */
export type WorkerAgentWatchConfig<Env = any> = Omit<AgentWatchConfig, "token"> & {
  token: string | TokenResolver<Env>;
  /**
   * token 缺失时的行为。一步式入口默认 `warn`（fail-open：照常响应页面，只停探针），
   * 避免 Worker 因为少一个 secret 整站 500；需要部署期 fail-fast 时传 `"throw"`。
   */
  onMissingToken?: MissingTokenBehavior;
  /** 缺失 warning 里使用的名字（如 `VISDENDA_TOKEN`），便于对上 wrangler secret。 */
  tokenName?: string;
};

/**
 * 请求模型一：**Fetch API**（`Request` → `Response`）。一套代码覆盖
 * Cloudflare Workers、Bun.serve、Deno、Vercel Edge、Netlify Edge、Astro、SvelteKit。
 *
 * response-aware：先跑 handler，再带真实 status 上报；第三个参数是 Worker 的 ctx 时，
 * 上报挂到 `ctx.waitUntil`，既不拖慢响应，也不会在实例结束后被截断。没有 ctx（Bun/Deno）
 * 就退回不 await 的 fire-and-forget。零依赖，任何 `export default { fetch }` 都吃。
 *
 * Token 来自 runtime env（推荐）：
 * ```ts
 * const handler = wrapFetch(
 *   { token: (env: Env) => env.VISDENDA_TOKEN, tokenName: "VISDENDA_TOKEN" },
 *   (request, env: Env, ctx: ExecutionContext) => app.fetch(request, env, ctx),
 * );
 * ```
 */
export const wrapFetch = <
  Env = any,
  Ctx = any,
  H extends FetchHandler<Env, Ctx> = FetchHandler<Env, Ctx>,
>(
  config: WorkerAgentWatchConfig<Env>,
  handler: H,
): H => {
  const { token, onMissingToken = "warn", tokenName, ...watchConfig } = config;
  const label = tokenName ?? "the site token";
  let warned = false;

  const warnMissing = (): void => {
    if (warned) return;
    warned = true;
    console.warn(
      `[agent-watch] ${label} is missing; probe reporting is disabled. Set it in your runtime's env/secret, or pass onMissingToken: "throw" to fail fast.`,
    );
  };

  const failMissing = (): never => {
    throw new Error(
      `[agent-watch] ${label} is missing; refusing to start the probe (onMissingToken: "throw")`,
    );
  };

  // 字面量 token：仍是模块级实例；空串在一步式入口里按 fail-open 处理。
  if (typeof token === "string") {
    const value = token.trim();
    if (value.length > 0) {
      return createAgentWatch({ ...watchConfig, token: value }).wrapFetch(handler);
    }
    if (onMissingToken === "throw") failMissing();
    warnMissing();
    return handler;
  }

  // 解析器：一个 token 一个实例。轮换得到新 token 时自然切到新实例；
  // 旧实例留在 Map 里（旧 token 的宽限期内仍可写）直到 isolate 回收。
  const byToken = new Map<string, H>();
  const wrapped = async (request: Request, ...args: never[]): Promise<Response> => {
    let resolved: string | null | undefined;
    try {
      resolved = token(args[0] as Env);
    } catch (error) {
      if (onMissingToken === "throw") throw error;
      warnMissing();
      return handler(request, args[0], args[1]);
    }
    const value = typeof resolved === "string" ? resolved.trim() : "";
    if (!value) {
      if (onMissingToken === "throw") failMissing();
      warnMissing();
      return handler(request, args[0], args[1]);
    }
    let probe = byToken.get(value);
    if (!probe) {
      probe = createAgentWatch({ ...watchConfig, token: value }).wrapFetch(handler);
      byToken.set(value, probe);
    }
    return probe(request, args[0], args[1]);
  };

  return wrapped as H;
};
