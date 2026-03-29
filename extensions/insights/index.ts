/**
 * index.ts — pi-insights extension entry point.
 *
 * Registers the /insights command. When run, it:
 *   1. Loads all qualifying sessions from ~/.pi/agent/sessions/
 *   2. Extracts per-session facets via LLM (cached to ~/.pi/insights/facets/)
 *   3. Runs 7 aggregate analysis prompts + at-a-glance summary
 *   4. Renders an interactive HTML report to ~/.pi/insights/report.html
 *
 * Install:
 *   pi install git:github.com/tars003/pi-insights
 *
 * Usage:
 *   /insights
 */

import type { ExtensionAPI, ExtensionCommandContext } from "@mariozechner/pi-coding-agent";
import { mkdir, writeFile } from "node:fs/promises";
import { loadAllSessions, FACETS_DIR, REPORT_FILE } from "./parser";
import { extractAllFacets } from "./facets";
import { runAnalysis } from "./analysis";
import { renderReport } from "./report";

const ZEN_EXE = "/mnt/c/Program Files/Zen Browser/zen.exe";

export default function (pi: ExtensionAPI) {
  pi.registerCommand("insights", {
    description: "Generate an HTML report analyzing your pi coding sessions",
    handler: async (args, ctx) => {
      const subcmd = (args ?? "").trim().toLowerCase();

      if (subcmd === "open") {
        await openReport(pi, ctx);
        return;
      }

      if (subcmd === "clear") {
        await clearCache(ctx);
        return;
      }

      await runInsights(pi, ctx);
    },
  });
}

async function openReport(pi: ExtensionAPI, ctx: ExtensionCommandContext): Promise<void> {
  const { ui } = ctx;
  try {
    const winPath = await pi.exec("wslpath", ["-w", REPORT_FILE]);
    if (winPath.code !== 0) throw new Error(winPath.stderr);
    const path = winPath.stdout.trim();
    await pi.exec(ZEN_EXE, [path]);
    ui.notify("Opened report in Zen Browser", "success");
  } catch (e: unknown) {
    ui.notify(`Could not open Zen Browser: ${e instanceof Error ? e.message : e}`, "error");
  }
}

async function clearCache(ctx: ExtensionCommandContext): Promise<void> {
  const { ui } = ctx;
  const { rm } = await import("node:fs/promises");
  try {
    await rm(FACETS_DIR, { recursive: true, force: true });
    await import("node:fs/promises").then((m) => m.mkdir(FACETS_DIR, { recursive: true }));
    ui.notify("Facets cache cleared — next /insights run will re-analyze all sessions", "success");
  } catch (e: unknown) {
    ui.notify(`Could not clear cache: ${e instanceof Error ? e.message : e}`, "error");
  }
}

async function runInsights(pi: ExtensionAPI, ctx: ExtensionCommandContext): Promise<void> {
  const { ui, model, modelRegistry } = ctx;

  // Check model is selected
  if (!model) {
    ui.notify("No model selected. Please select a model with /model first.", "error");
    return;
  }

  // Check auth
  ui.setStatus("insights", "Checking auth...");
  const auth = await modelRegistry.getApiKeyAndHeaders(model);
  if (!auth.ok) {
    ui.notify(`Auth error: ${auth.error}`, "error");
    ui.setStatus("insights", "");
    return;
  }

  // Ensure output dirs exist
  try {
    await mkdir(FACETS_DIR, { recursive: true });
  } catch {
    ui.notify(`Could not create ${FACETS_DIR}`, "error");
    ui.setStatus("insights", "");
    return;
  }

  // Stage 1: Load sessions
  ui.setStatus("insights", "Loading sessions...");
  const sessions = await loadAllSessions();

  if (sessions.length === 0) {
    ui.notify(
      "No qualifying sessions found in ~/.pi/agent/sessions/ (need ≥2 user messages and ≥1 minute duration)",
      "warning",
    );
    ui.setStatus("insights", "");
    return;
  }

  ui.notify(`Found ${sessions.length} sessions across ${countProjects(sessions)} projects`, "info");

  // Stage 2 & 3: Extract facets (with caching)
  const facets = await extractAllFacets(
    sessions,
    model,
    { apiKey: auth.apiKey, headers: auth.headers },
    FACETS_DIR,
    (current, total) => {
      if (total > 0) {
        ui.setStatus("insights", `Analyzing sessions ${current}/${total}...`);
      }
    },
  );

  // Stage 4 & 5: Run analysis prompts
  const insights = await runAnalysis(
    sessions,
    facets,
    model,
    { apiKey: auth.apiKey, headers: auth.headers },
    (step) => ui.setStatus("insights", `Analysis: ${step}...`),
  );

  // Stage 6: Render & save HTML report
  ui.setStatus("insights", "Rendering report...");
  const html = renderReport(sessions, facets, insights);

  try {
    await writeFile(REPORT_FILE, html, "utf8");
  } catch {
    ui.notify(`Could not write report to ${REPORT_FILE}`, "error");
    ui.setStatus("insights", "");
    return;
  }

  ui.setStatus("insights", "");
  ui.notify(`✓ Report saved → ${REPORT_FILE}`, "success");

  // Auto-open in Zen Browser
  await openReport(pi, ctx);
}

function countProjects(sessions: { project: string }[]): number {
  return new Set(sessions.map((s) => s.project)).size;
}
