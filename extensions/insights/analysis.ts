/**
 * analysis.ts — Aggregate statistics + 7 specialized analysis prompts + at-a-glance summary.
 *
 * Adapted from Claude Code's /insights pipeline but with pi-specific fields:
 * - Uses "pi" instead of "Claude Code" throughout
 * - References pi features (extensions, skills, headless mode, model switching, branching)
 * - Includes pi-specific metrics (cost, cache tokens, thinking usage, model switches)
 * - "workflow_notes" instead of "claude_md_additions" (pi doesn't have a fixed CLAUDE.md)
 */

import { complete } from "@mariozechner/pi-ai";
import type { SessionMetadata } from "./parser";
import type { SessionFacets } from "./facets";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AggregatedStats {
  totalSessions: number;
  analyzedSessions: number;
  dateRange: { start: string; end: string };
  totalMessages: number;
  totalHours: number;
  totalCostUsd: number;
  avgCostPerSession: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  topTools: { name: string; count: number }[];
  topGoals: { name: string; count: number }[];
  outcomes: Record<string, number>;
  satisfaction: Record<string, number>;
  friction: Record<string, number>;
  success: Record<string, number>;
  modelUsage: { model: string; sessions: number }[];
  thinkingSessionCount: number;
  sessionsByProject: { project: string; count: number }[];
  activeDays: number;
}

export interface InsightsReport {
  stats: AggregatedStats;
  projectAreas: {
    areas: { name: string; session_count: number; description: string }[];
  };
  interactionStyle: { narrative: string; key_pattern: string };
  whatWorks: {
    intro: string;
    impressive_workflows: { title: string; description: string }[];
  };
  friction: {
    intro: string;
    categories: { category: string; description: string; examples: string[] }[];
  };
  suggestions: {
    workflow_notes: { addition: string; why: string; prompt_scaffold: string }[];
    features_to_try: { feature: string; one_liner: string; why_for_you: string; example_code: string }[];
    usage_patterns: { title: string; suggestion: string; detail: string; copyable_prompt: string }[];
  };
  onTheHorizon: {
    intro: string;
    opportunities: {
      title: string;
      whats_possible: string;
      how_to_try: string;
      copyable_prompt: string;
    }[];
  };
  funEnding: { headline: string; detail: string };
  atAGlance: {
    whats_working: string;
    whats_hindering: string;
    quick_wins: string;
    ambitious_workflows: string;
  };
}

type ModelArg = Parameters<typeof complete>[0];
type AuthArg = { apiKey?: string; headers?: Record<string, string> };

// ─── Aggregation ──────────────────────────────────────────────────────────────

function aggregateStats(
  sessions: SessionMetadata[],
  facets: Map<string, SessionFacets>,
): AggregatedStats {
  const totalMessages = sessions.reduce(
    (s, m) => s + m.userMessageCount + m.assistantTurnCount,
    0,
  );
  const totalHours = sessions.reduce((s, m) => s + m.durationMinutes, 0) / 60;
  const totalCostUsd = sessions.reduce((s, m) => s + m.totalCostUsd, 0);
  const totalInputTokens = sessions.reduce((s, m) => s + m.inputTokens, 0);
  const totalOutputTokens = sessions.reduce((s, m) => s + m.outputTokens, 0);
  const totalCacheReadTokens = sessions.reduce((s, m) => s + m.cacheReadTokens, 0);
  const thinkingSessionCount = sessions.filter((m) => m.thinkingUsed).length;

  // Tool counts across all sessions
  const allTools: Record<string, number> = {};
  for (const s of sessions) {
    for (const [k, v] of Object.entries(s.toolCounts)) {
      allTools[k] = (allTools[k] ?? 0) + v;
    }
  }
  const topTools = Object.entries(allTools)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 8)
    .map(([name, count]) => ({ name, count }));

  // Goals, outcomes, satisfaction, friction, success from facets
  const goalCounts: Record<string, number> = {};
  const outcomes: Record<string, number> = {};
  const satisfaction: Record<string, number> = {};
  const frictionCounts: Record<string, number> = {};
  const successCounts: Record<string, number> = {};

  for (const f of facets.values()) {
    for (const [k, v] of Object.entries(f.goalCategories)) goalCounts[k] = (goalCounts[k] ?? 0) + v;
    outcomes[f.outcome] = (outcomes[f.outcome] ?? 0) + 1;
    for (const [k, v] of Object.entries(f.userSatisfactionCounts)) satisfaction[k] = (satisfaction[k] ?? 0) + v;
    for (const [k, v] of Object.entries(f.frictionCounts)) frictionCounts[k] = (frictionCounts[k] ?? 0) + v;
    successCounts[f.primarySuccess] = (successCounts[f.primarySuccess] ?? 0) + 1;
  }

  const topGoals = Object.entries(goalCounts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 8)
    .map(([name, count]) => ({ name, count }));

  // Model usage: count sessions per model string
  const modelSessionCount: Record<string, number> = {};
  for (const s of sessions) {
    for (const m of s.modelsUsed) {
      modelSessionCount[m] = (modelSessionCount[m] ?? 0) + 1;
    }
  }
  const modelUsage = Object.entries(modelSessionCount)
    .sort(([, a], [, b]) => b - a)
    .map(([model, sessions]) => ({ model, sessions }));

  // Sessions by project
  const projectCount: Record<string, number> = {};
  for (const s of sessions) {
    projectCount[s.project] = (projectCount[s.project] ?? 0) + 1;
  }
  const sessionsByProject = Object.entries(projectCount)
    .sort(([, a], [, b]) => b - a)
    .map(([project, count]) => ({ project, count }));

  // Active days
  const daySet = new Set<string>();
  for (const s of sessions) daySet.add(s.startTime.toISOString().slice(0, 10));
  const activeDays = daySet.size;

  const start = sessions[0]?.startTime.toISOString().slice(0, 10) ?? "N/A";
  const end = sessions[sessions.length - 1]?.endTime.toISOString().slice(0, 10) ?? "N/A";

  return {
    totalSessions: sessions.length,
    analyzedSessions: facets.size,
    dateRange: { start, end },
    totalMessages,
    totalHours: Math.round(totalHours * 10) / 10,
    totalCostUsd: Math.round(totalCostUsd * 100) / 100,
    avgCostPerSession: sessions.length > 0 ? Math.round((totalCostUsd / sessions.length) * 100) / 100 : 0,
    totalInputTokens,
    totalOutputTokens,
    totalCacheReadTokens,
    topTools,
    topGoals,
    outcomes,
    satisfaction,
    friction: frictionCounts,
    success: successCounts,
    modelUsage,
    thinkingSessionCount,
    sessionsByProject,
    activeDays,
  };
}

// ─── LLM helper ───────────────────────────────────────────────────────────────

async function callLLM<T>(
  model: ModelArg,
  auth: AuthArg,
  prompt: string,
  fallback: T,
  maxTokens = 4096,
): Promise<T> {
  try {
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
      { apiKey: auth.apiKey, headers: auth.headers, maxTokens },
    );

    const text = response.content
      .filter((c): c is { type: "text"; text: string } => c.type === "text")
      .map((c) => c.text)
      .join("");

    const cleaned = text
      .replace(/^```json\s*/m, "")
      .replace(/^```\s*/m, "")
      .replace(/\s*```$/m, "")
      .trim();
    return JSON.parse(cleaned) as T;
  } catch {
    return fallback;
  }
}

// ─── Context builder ──────────────────────────────────────────────────────────

function buildContext(stats: AggregatedStats, facets: Map<string, SessionFacets>): string {
  const allFacets = Array.from(facets.values());

  const summaries = allFacets
    .filter((f) => f.briefSummary)
    .slice(0, 50)
    .map((f, i) => `${i + 1}. ${f.briefSummary}`)
    .join("\n");

  const frictionDetails = allFacets
    .filter((f) => f.frictionDetail)
    .slice(0, 20)
    .map((f, i) => `${i + 1}. ${f.frictionDetail}`)
    .join("\n");

  const goals = allFacets
    .map((f) => f.underlyingGoal)
    .filter(Boolean)
    .slice(0, 15)
    .map((g, i) => `${i + 1}. ${g}`)
    .join("\n");

  return `USAGE STATS:
- Sessions: ${stats.totalSessions} (${stats.analyzedSessions} analyzed)
- Date range: ${stats.dateRange.start} to ${stats.dateRange.end}
- Active days: ${stats.activeDays}
- Total messages: ${stats.totalMessages}
- Total time: ${stats.totalHours} hours
- Total cost: $${stats.totalCostUsd}
- Avg cost per session: $${stats.avgCostPerSession}
- Total tokens: ${(stats.totalInputTokens / 1e6).toFixed(2)}M in + ${(stats.totalOutputTokens / 1e6).toFixed(2)}M out
- Cache efficiency: ${(stats.totalCacheReadTokens / 1e6).toFixed(2)}M tokens served from cache
- Sessions using thinking mode: ${stats.thinkingSessionCount}/${stats.totalSessions}

TOP TOOLS: ${stats.topTools.map((t) => `${t.name}(${t.count})`).join(", ")}

TOP GOALS: ${stats.topGoals.map((g) => `${g.name}(${g.count})`).join(", ")}

OUTCOMES: ${Object.entries(stats.outcomes).map(([k, v]) => `${k}: ${v}`).join(", ")}

SATISFACTION: ${Object.entries(stats.satisfaction).map(([k, v]) => `${k}: ${v}`).join(", ")}

FRICTION: ${Object.entries(stats.friction).map(([k, v]) => `${k}: ${v}`).join(", ")}

MODELS: ${stats.modelUsage.map((m) => `${m.model}(${m.sessions} sessions)`).join(", ")}

PROJECTS: ${stats.sessionsByProject.map((p) => `${p.project}(${p.count})`).join(", ")}

SESSION SUMMARIES:
${summaries || "(none)"}

FRICTION DETAILS:
${frictionDetails || "(none)"}

UNDERLYING GOALS:
${goals || "(none)"}`;
}

// ─── Analysis prompts ─────────────────────────────────────────────────────────

const PI_FEATURES_REFERENCE = `## PI FEATURES REFERENCE (pick from these for features_to_try):

1. **Extensions**: TypeScript modules that extend pi — register custom tools the LLM can call,
   slash commands, and event hooks (intercept tool calls, inject context, automate workflows).
   - How to use: Create ~/.pi/agent/extensions/my-ext.ts or install via
     \`pi install git:github.com/user/repo\`
   - Good for: custom tools, safety guardrails, external API integrations, project automation

2. **Skills**: Reusable markdown instructions invoked with a /skill:name command.
   - How to use: Create ~/.pi/agent/skills/my-skill/SKILL.md, then type \`/skill:my-skill\`
   - Good for: repetitive workflows — /skill:commit, /skill:pr-review, /skill:deploy, /skill:standup

3. **Headless Mode**: Run pi non-interactively from scripts and CI/CD pipelines.
   - How to use: \`pi -p "fix all ESLint errors" --allowedTools "Edit,Read,Bash"\`
   - Good for: CI/CD integration, batch processing, scheduled maintenance tasks

4. **Model Switching**: Switch models mid-session for different task types.
   - How to use: Ctrl+P to cycle models, /model to browse all available models
   - Good for: fast model for exploration, powerful model for complex implementation

5. **Session Branching**: Explore alternative approaches without losing your current path.
   - How to use: /tree to navigate the session tree and branch from any point
   - Good for: trying two approaches in parallel, recovering from wrong directions`;

function projectAreasPrompt(ctx: string): string {
  return `Analyze this pi coding agent usage data and identify project areas.

${ctx}

RESPOND WITH ONLY A VALID JSON OBJECT — no markdown, no explanation:
{
  "areas": [
    {
      "name": "Area name",
      "session_count": N,
      "description": "2-3 sentences about what was worked on and how pi was used here."
    }
  ]
}

Include 4-5 areas. Group by project or theme. Skip trivial warmup sessions.`;
}

function interactionStylePrompt(ctx: string): string {
  return `Analyze this pi coding agent usage data and describe the user's interaction style.

${ctx}

RESPOND WITH ONLY A VALID JSON OBJECT — no markdown, no explanation:
{
  "narrative": "2-3 paragraphs analyzing HOW the user interacts with pi. Use second person 'you'. Cover: do you iterate quickly vs write detailed upfront specs? Do you interrupt often or let pi run? Do you use thinking mode heavily? Include specific examples from the session data. Use **bold** for key insights.",
  "key_pattern": "One sentence summary of the most distinctive interaction pattern."
}`;
}

function whatWorksPrompt(ctx: string): string {
  return `Analyze this pi coding agent usage data and identify what's working well for this user. Use second person ("you").

${ctx}

RESPOND WITH ONLY A VALID JSON OBJECT — no markdown, no explanation:
{
  "intro": "1 sentence of context",
  "impressive_workflows": [
    {
      "title": "Short title (3-6 words)",
      "description": "2-3 sentences describing the impressive workflow or approach. Use 'you' not 'the user'."
    }
  ]
}

Include 3 impressive workflows based on actual session data.`;
}

function frictionPrompt(ctx: string): string {
  return `Analyze this pi coding agent usage data and identify friction points for this user. Use second person ("you").

${ctx}

RESPOND WITH ONLY A VALID JSON OBJECT — no markdown, no explanation:
{
  "intro": "1 sentence summarizing the overall friction pattern",
  "categories": [
    {
      "category": "Concrete category name",
      "description": "1-2 sentences explaining this friction and what could be done differently. Use 'you' not 'the user'.",
      "examples": ["Specific example from the data", "Another specific example"]
    }
  ]
}

Include 3 friction categories with 2 examples each. Be honest and specific.`;
}

function suggestionsPrompt(ctx: string): string {
  return `Analyze this pi coding agent usage data and suggest improvements.

${ctx}

${PI_FEATURES_REFERENCE}

RESPOND WITH ONLY A VALID JSON OBJECT — no markdown, no explanation:
{
  "workflow_notes": [
    {
      "addition": "A specific instruction to codify based on session patterns. E.g., 'Always run the test suite after modifying authentication files'",
      "why": "1 sentence explaining why this would help based on actual sessions",
      "prompt_scaffold": "A ready-to-use prompt you can copy to pi. E.g., 'Run the full test suite and fix any failures before we consider this done'"
    }
  ],
  "features_to_try": [
    {
      "feature": "Feature name from PI FEATURES REFERENCE above",
      "one_liner": "What it does",
      "why_for_you": "Why this would specifically help based on your session patterns",
      "example_code": "Actual command or snippet to copy and run"
    }
  ],
  "usage_patterns": [
    {
      "title": "Short pattern title",
      "suggestion": "1-2 sentence summary",
      "detail": "3-4 sentences explaining how this applies to your specific work patterns",
      "copyable_prompt": "A specific prompt you can copy and try right now"
    }
  ]
}

IMPORTANT for workflow_notes: PRIORITIZE instructions the user repeated across 2+ sessions —
that's a prime candidate to codify once so they don't repeat it.
Include 2-3 items per category. Features must come from PI FEATURES REFERENCE.`;
}

function onTheHorizonPrompt(ctx: string): string {
  return `Analyze this pi coding agent usage data and identify future opportunities.

${ctx}

RESPOND WITH ONLY A VALID JSON OBJECT — no markdown, no explanation:
{
  "intro": "1 sentence about the evolution of AI-assisted development",
  "opportunities": [
    {
      "title": "Short title (4-8 words)",
      "whats_possible": "2-3 ambitious sentences about what autonomous workflows will look like",
      "how_to_try": "1-2 sentences about relevant pi tooling to start experimenting with",
      "copyable_prompt": "A detailed prompt to try today that pushes the boundary"
    }
  ]
}

Include 3 opportunities. Think big — autonomous workflows, multi-step automation,
iterating against tests without intervention, self-healing scripts.`;
}

function funEndingPrompt(ctx: string): string {
  return `Analyze this pi coding agent usage data and find a memorable moment.

${ctx}

RESPOND WITH ONLY A VALID JSON OBJECT — no markdown, no explanation:
{
  "headline": "A memorable QUALITATIVE moment from the transcripts — not a statistic. Something human, funny, surprising, or unexpectedly delightful.",
  "detail": "Brief context about when or where this happened and why it stands out."
}

Look for something genuinely interesting or amusing from the session summaries and underlying goals.`;
}

function atAGlancePrompt(ctx: string, insights: Omit<InsightsReport, "atAGlance" | "stats">): string {
  return `You're writing an "At a Glance" summary for a pi coding agent insights report. Help the user understand their usage and improve how they work with AI.

Use this 4-part structure:

1. **What's working** — What is this user's unique style and what impactful things have they done?
   High-level, no specific tool call details. Not fluffy — be concrete.

2. **What's hindering you** — Split into (a) pi's fault: misunderstandings, wrong approaches,
   unnecessary interruptions; and (b) user-side: patterns that create friction like unclear
   context or repeated instructions they could codify. Be honest but constructive.

3. **Quick wins to try** — 1-2 specific pi features or workflow techniques from the suggestions
   below that would have the highest impact. Be specific.

4. **Ambitious workflows for better models** — As models improve over the next 3-6 months,
   what workflows become unlocked? Draw from the On The Horizon section.

Keep each section to 2-3 short sentences. No numerical stats. Coaching tone.

${ctx}

## Project Areas
${JSON.stringify(insights.projectAreas?.areas?.slice(0, 3) ?? [])}

## What's Working
${JSON.stringify(insights.whatWorks?.impressive_workflows?.slice(0, 2) ?? [])}

## Friction
${JSON.stringify(insights.friction?.categories?.slice(0, 2) ?? [])}

## Features to Try
${JSON.stringify(insights.suggestions?.features_to_try ?? [])}

## On the Horizon
${JSON.stringify(insights.onTheHorizon?.opportunities?.slice(0, 2) ?? [])}

RESPOND WITH ONLY A VALID JSON OBJECT — no markdown, no explanation:
{
  "whats_working": "...",
  "whats_hindering": "...",
  "quick_wins": "...",
  "ambitious_workflows": "..."
}`;
}

// ─── Public API ───────────────────────────────────────────────────────────────

type ProgressCallback = (step: string) => void;

export async function runAnalysis(
  sessions: SessionMetadata[],
  facets: Map<string, SessionFacets>,
  model: ModelArg,
  auth: AuthArg,
  onProgress?: ProgressCallback,
): Promise<InsightsReport> {
  const stats = aggregateStats(sessions, facets);
  const ctx = buildContext(stats, facets);

  onProgress?.("project areas");
  const projectAreas = await callLLM(
    model, auth, projectAreasPrompt(ctx),
    { areas: [] },
  );

  onProgress?.("interaction style");
  const interactionStyle = await callLLM(
    model, auth, interactionStylePrompt(ctx),
    { narrative: "", key_pattern: "" },
  );

  onProgress?.("what works");
  const whatWorks = await callLLM(
    model, auth, whatWorksPrompt(ctx),
    { intro: "", impressive_workflows: [] },
  );

  onProgress?.("friction");
  const friction = await callLLM(
    model, auth, frictionPrompt(ctx),
    { intro: "", categories: [] },
  );

  onProgress?.("suggestions");
  const suggestions = await callLLM(
    model, auth, suggestionsPrompt(ctx),
    { workflow_notes: [], features_to_try: [], usage_patterns: [] },
  );

  onProgress?.("on the horizon");
  const onTheHorizon = await callLLM(
    model, auth, onTheHorizonPrompt(ctx),
    { intro: "", opportunities: [] },
  );

  onProgress?.("memorable moment");
  const funEnding = await callLLM(
    model, auth, funEndingPrompt(ctx),
    { headline: "Every session is a stepping stone.", detail: "" },
    1024,
  );

  const partial = { projectAreas, interactionStyle, whatWorks, friction, suggestions, onTheHorizon, funEnding };

  onProgress?.("at a glance");
  const atAGlance = await callLLM(
    model, auth, atAGlancePrompt(ctx, partial),
    { whats_working: "", whats_hindering: "", quick_wins: "", ambitious_workflows: "" },
    2048,
  );

  return { stats, ...partial, atAGlance };
}
