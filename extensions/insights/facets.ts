/**
 * facets.ts — Per-session LLM facet extraction with disk caching.
 *
 * For each session, runs a structured LLM prompt to extract qualitative
 * assessments (goal category, outcome, satisfaction, friction, etc.).
 * Results are cached to ~/.pi/insights/facets/<sessionId>.json so subsequent
 * runs only analyze new sessions.
 */

import { complete } from "@mariozechner/pi-ai";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SessionMetadata } from "./parser";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SessionFacets {
  sessionId: string;
  underlyingGoal: string;
  goalCategories: Record<string, number>;
  outcome:
    | "fully_achieved"
    | "mostly_achieved"
    | "partially_achieved"
    | "not_achieved"
    | "unclear_from_transcript";
  userSatisfactionCounts: Record<string, number>;
  piHelpfulness:
    | "unhelpful"
    | "slightly_helpful"
    | "moderately_helpful"
    | "very_helpful"
    | "essential";
  sessionType:
    | "single_task"
    | "multi_task"
    | "iterative_refinement"
    | "exploration"
    | "quick_question";
  frictionCounts: Record<string, number>;
  frictionDetail: string;
  primarySuccess:
    | "none"
    | "fast_accurate_search"
    | "correct_code_edits"
    | "good_explanations"
    | "proactive_help"
    | "multi_file_changes"
    | "good_debugging";
  briefSummary: string;
}

type ModelArg = Parameters<typeof complete>[0];
type AuthArg = { apiKey?: string; headers?: Record<string, string> };

// ─── Prompt ───────────────────────────────────────────────────────────────────

const FACET_PROMPT = `Analyze this pi coding agent session and extract structured facets.

CRITICAL GUIDELINES:

1. **goal_categories**: Count ONLY what the USER explicitly asked for.
   - DO NOT count pi's autonomous codebase exploration
   - DO NOT count work pi decided to do on its own
   - ONLY count when user says "can you...", "please...", "I need...", "let's..."

2. **user_satisfaction_counts**: Base ONLY on explicit user signals.
   - "Yay!", "great!", "perfect!" → happy
   - "thanks", "looks good", "that works" → satisfied
   - "ok, now let's..." (continuing without complaint) → likely_satisfied
   - "that's not right", "try again" → dissatisfied
   - "this is broken", "I give up" → frustrated

3. **friction_counts**: Be specific about what went wrong.
   - misunderstood_request: pi interpreted the request incorrectly
   - wrong_approach: Right goal, wrong solution method
   - buggy_code: Code didn't work correctly
   - user_rejected_action: User said no/stop to a proposed action
   - excessive_changes: Over-engineered or changed too much
   - user_interrupted: User pressed Escape mid-generation
   - tool_failed: A tool call returned an error
   - user_unclear: User's request was ambiguous

4. Goal categories to use: debug_investigate, implement_feature, fix_bug,
   write_script_tool, refactor_code, configure_system, analyze_data,
   understand_codebase, write_tests, write_docs, deploy_infra, warmup_minimal

5. If the session is very short or just a warmup, use warmup_minimal.

SESSION:
{TRANSCRIPT}

RESPOND WITH ONLY A VALID JSON OBJECT — no markdown, no explanation:
{
  "underlying_goal": "What the user fundamentally wanted to achieve",
  "goal_categories": {"category_name": count},
  "outcome": "fully_achieved | mostly_achieved | partially_achieved | not_achieved | unclear_from_transcript",
  "user_satisfaction_counts": {"happy": 0, "satisfied": 0, "likely_satisfied": 0, "dissatisfied": 0, "frustrated": 0},
  "pi_helpfulness": "unhelpful | slightly_helpful | moderately_helpful | very_helpful | essential",
  "session_type": "single_task | multi_task | iterative_refinement | exploration | quick_question",
  "friction_counts": {"friction_type": count},
  "friction_detail": "One sentence describing the main friction point, or empty string",
  "primary_success": "none | fast_accurate_search | correct_code_edits | good_explanations | proactive_help | multi_file_changes | good_debugging",
  "brief_summary": "One sentence: what user wanted and whether they got it"
}`;

// ─── Cache helpers ─────────────────────────────────────────────────────────────

async function loadCached(sessionId: string, facetsDir: string): Promise<SessionFacets | null> {
  try {
    const raw = await readFile(join(facetsDir, `${sessionId}.json`), "utf8");
    return JSON.parse(raw) as SessionFacets;
  } catch {
    return null;
  }
}

async function saveToCache(facets: SessionFacets, facetsDir: string): Promise<void> {
  try {
    await writeFile(join(facetsDir, `${facets.sessionId}.json`), JSON.stringify(facets, null, 2), "utf8");
  } catch {
    // non-fatal
  }
}

// ─── Parsing ──────────────────────────────────────────────────────────────────

function parseFacets(sessionId: string, text: string): SessionFacets | null {
  try {
    const cleaned = text
      .replace(/^```json\s*/m, "")
      .replace(/^```\s*/m, "")
      .replace(/\s*```$/m, "")
      .trim();
    const p = JSON.parse(cleaned);
    return {
      sessionId,
      underlyingGoal: p.underlying_goal ?? "",
      goalCategories: p.goal_categories ?? {},
      outcome: p.outcome ?? "unclear_from_transcript",
      userSatisfactionCounts: p.user_satisfaction_counts ?? {},
      piHelpfulness: p.pi_helpfulness ?? "moderately_helpful",
      sessionType: p.session_type ?? "single_task",
      frictionCounts: p.friction_counts ?? {},
      frictionDetail: p.friction_detail ?? "",
      primarySuccess: p.primary_success ?? "none",
      briefSummary: p.brief_summary ?? "",
    };
  } catch {
    return null;
  }
}

// ─── Single-session extraction ────────────────────────────────────────────────

async function extractFacets(
  session: SessionMetadata,
  model: ModelArg,
  auth: AuthArg,
): Promise<SessionFacets | null> {
  const prompt = FACET_PROMPT.replace("{TRANSCRIPT}", session.transcript || "(empty session)");

  const response = await complete(
    model,
    {
      messages: [
        {
          role: "user" as const,
          content: [{ type: "text" as const, text: prompt }],
          timestamp: Date.now(),
        },
      ],
    },
    {
      apiKey: auth.apiKey,
      headers: auth.headers,
      maxTokens: 1024,
    },
  );

  const text = response.content
    .filter((c): c is { type: "text"; text: string } => c.type === "text")
    .map((c) => c.text)
    .join("");

  return parseFacets(session.sessionId, text);
}

// ─── Public API ───────────────────────────────────────────────────────────────

const MAX_NEW_PER_RUN = 50;

/**
 * Extract facets for all sessions, using cache where available.
 * Processes up to MAX_NEW_PER_RUN new sessions per run.
 * Calls onProgress(current, total) after each new session.
 */
export async function extractAllFacets(
  sessions: SessionMetadata[],
  model: ModelArg,
  auth: AuthArg,
  facetsDir: string,
  onProgress?: (current: number, total: number) => void,
): Promise<Map<string, SessionFacets>> {
  const result = new Map<string, SessionFacets>();

  // Load cached facets first
  const toAnalyze: SessionMetadata[] = [];
  for (const session of sessions) {
    const cached = await loadCached(session.sessionId, facetsDir);
    if (cached) {
      result.set(session.sessionId, cached);
    } else {
      toAnalyze.push(session);
    }
  }

  // Analyze up to MAX_NEW_PER_RUN new sessions
  const batch = toAnalyze.slice(0, MAX_NEW_PER_RUN);
  let processed = 0;

  for (const session of batch) {
    onProgress?.(processed, batch.length);
    try {
      const facets = await extractFacets(session, model, auth);
      if (facets) {
        result.set(session.sessionId, facets);
        await saveToCache(facets, facetsDir);
      }
    } catch {
      // Skip failed sessions — don't abort the whole run
    }
    processed++;
  }

  onProgress?.(batch.length, batch.length);
  return result;
}
