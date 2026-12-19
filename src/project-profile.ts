/**
 * Canonical `ProjectProfile` shape shared by `agent-watch detect --json`,
 * `agent-watch init` detection, and the backend GitHub repository analyzer.
 *
 * Mirrors `projectProfileSchema` in `packages/contracts/src/content/code-delivery.ts`.
 * This module is type-only and node-free so the root (Workers-safe) entry can re-export
 * the type without pulling `node:fs` into an edge bundle.
 */

export type ProjectFramework =
  | "workers"
  | "next"
  | "astro"
  | "sveltekit"
  | "nuxt"
  | "react-router"
  | "hono"
  | "express"
  | "fastify"
  | "koa"
  | "bun"
  | "deno"
  | "vite"
  | "manual";

export type ProjectPackageManager = "npm" | "pnpm" | "yarn" | "bun" | "deno" | "unknown";

export type ProjectAgentWatch = {
  installed: boolean;
  version: string | null;
  probePath: string | null;
  markdownNegotiation: boolean | null;
};

export type ProjectContentConventions = {
  contentRoot: string | null;
  routePattern: string | null;
  fileExtensions: string[];
  frontmatterFields: string[];
  usesDataArray: boolean | null;
  imagePathPattern: string | null;
};

export type ProjectConfidence = "high" | "medium" | "low";

export type ProjectProfile = {
  framework: ProjectFramework;
  frameworkVersion: string | null;
  router: string | null;
  entry: string | null;
  packageManager: ProjectPackageManager;
  agentWatch: ProjectAgentWatch;
  markdownNegotiation: boolean | null;
  contentConventions: ProjectContentConventions;
  confidence: ProjectConfidence;
  reasons: string[];
  detectedAt: string;
};
