/**
 * `agent-watch detect [dir] [--json]`: read-only project detection.
 * Prints the canonical ProjectProfile shared with init and the backend GitHub analyzer.
 */
import { stat } from "node:fs/promises";
import { resolve } from "node:path";

import type { ProjectProfile } from "../project-profile";
import { detectProjectProfile } from "./profile";
import type { CliIO, DetectOptions } from "./types";

const directoryProblem = async (root: string): Promise<string | null> => {
  try {
    const info = await stat(root);
    if (!info.isDirectory()) return `not a directory: ${root}`;
    return null;
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
    if (code === "ENOENT") return `directory not found: ${root}`;
    return `cannot read directory: ${root}`;
  }
};

const yesNo = (value: boolean | null): string =>
  value === null ? "unknown" : value ? "yes" : "no";

const renderHuman = (profile: ProjectProfile, root: string): string => {
  const lines: string[] = [
    "agent-watch detect",
    `Root: ${root}`,
    `Framework: ${profile.framework}${profile.frameworkVersion === null ? "" : ` (${profile.frameworkVersion})`}`,
    `Router: ${profile.router ?? "-"}`,
    `Entry: ${profile.entry ?? "-"}`,
    `Package manager: ${profile.packageManager}`,
    `Agent Watch: ${profile.agentWatch.installed ? "installed" : "not installed"}`,
  ];
  if (profile.agentWatch.version !== null) {
    lines.push(`  version: ${profile.agentWatch.version}`);
  }
  lines.push(`  probe: ${profile.agentWatch.probePath ?? "-"}`);
  lines.push(`  markdown negotiation: ${yesNo(profile.agentWatch.markdownNegotiation)}`);
  lines.push(`Markdown negotiation: ${yesNo(profile.markdownNegotiation)}`);
  lines.push("Content conventions:");
  lines.push(`  contentRoot: ${profile.contentConventions.contentRoot ?? "-"}`);
  lines.push(`  routePattern: ${profile.contentConventions.routePattern ?? "-"}`);
  lines.push(
    `  fileExtensions: ${
      profile.contentConventions.fileExtensions.length === 0
        ? "-"
        : profile.contentConventions.fileExtensions.join(", ")
    }`,
  );
  lines.push(
    `  frontmatterFields: ${
      profile.contentConventions.frontmatterFields.length === 0
        ? "-"
        : profile.contentConventions.frontmatterFields.join(", ")
    }`,
  );
  lines.push(`  usesDataArray: ${yesNo(profile.contentConventions.usesDataArray)}`);
  lines.push(`  imagePathPattern: ${profile.contentConventions.imagePathPattern ?? "-"}`);
  lines.push(`Confidence: ${profile.confidence}`);
  lines.push("Reasons:");
  if (profile.reasons.length === 0) {
    lines.push("  -");
  } else {
    for (const reason of profile.reasons) lines.push(`  - ${reason}`);
  }
  lines.push(`Detected: ${profile.detectedAt}`);
  return `${lines.join("\n")}\n`;
};

export const runDetect = async (options: DetectOptions, io: CliIO): Promise<number> => {
  const root = resolve(io.cwd, options.cwd);
  const problem = await directoryProblem(root);
  if (problem !== null) {
    io.stderr(`agent-watch: ${problem}\n`);
    return 2;
  }

  if (options.verbose) io.stderr(`agent-watch: root ${root}\n`);
  const profile = await detectProjectProfile(
    root,
    options.framework === undefined ? {} : { framework: options.framework },
  );

  if (options.json) {
    io.stdout(`${JSON.stringify(profile, null, 2)}\n`);
  } else {
    io.stdout(renderHuman(profile, root));
  }
  return 0;
};
