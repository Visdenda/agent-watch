/**
 * CLI 的内部 barrel（仅测试与 bin 使用；不是 package.json 的导出面）。
 *
 * 库入口（`src/index.ts`、`src/workers.ts` 等）绝不能 import 这里：CLI 依赖
 * `node:fs` / `node:http`，一旦进库入口，Workers bundle 门禁会失败。
 */
export { parseCliArgs, UsageError, type CliCommand, type ParsedCli } from "./args";
export { runCli } from "./run";
export { buildInitPlan, runInit } from "./init";
export {
  analyzeProject,
  detectProject,
  detectProjectProfile,
  type AnalyzeProjectOptions,
  type ProjectAnalysis,
} from "./profile";
export { runDetect } from "./detect";
export { runCheck } from "./check";
export { runCi, runDoctor } from "./doctor";
export { decodeUa, loadCrawlerDecoder, runMock, startMockServer } from "./mock";
export { runExplain, runReport } from "./report";
export { CLI_VERSION, helpText, versionText } from "./help";
export type {
  ProjectAgentWatch,
  ProjectConfidence,
  ProjectContentConventions,
  ProjectFramework,
  ProjectPackageManager,
  ProjectProfile,
} from "../project-profile";
export type {
  CheckOptions,
  CiOptions,
  CliIO,
  DetectOptions,
  DoctorOptions,
  ExplainOptions,
  FrameworkId,
  InitFilePlan,
  InitOptions,
  InitPlan,
  MockEvent,
  MockOptions,
  MockServer,
  MockServerOptions,
  PackageManager,
  ProjectDetection,
  ReportOptions,
  WorkerEntry,
} from "./types";
