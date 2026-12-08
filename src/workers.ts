/**
 * 子路径入口：Fetch API 形态（`Request → Response`）。Cloudflare Workers、Bun.serve、
 * Deno、Vercel/Netlify Edge 都是这一套；`wrapFetch(config, handler)` 是
 * `createAgentWatch(config).wrapFetch(handler)` 的一步式便捷入口。
 *
 * 一步式用户不需要再建实例就能自检：`checkProbe(env.VISDENDA_TOKEN)` /
 * `verifyProbe(...)` 直接打 `POST /v1/probe/check`。
 */
export { wrapFetch, type WorkerAgentWatchConfig } from "./adapters/fetch";
export {
  checkProbe,
  verifyProbe,
  type FetchHandler,
  type ProbeCheckOptions,
  type TokenResolver,
} from "./probe";
