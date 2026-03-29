/**
 * parser.ts — Session file discovery, JSONL parsing, and metadata extraction.
 *
 * Reads all .jsonl session files from ~/.pi/agent/sessions/, parses each one,
 * extracts structured metadata, and builds a clean transcript for LLM analysis.
 */

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

export const SESSIONS_DIR = join(homedir(), ".pi", "agent", "sessions");
export const INSIGHTS_DIR = join(homedir(), ".pi", "insights");
export const FACETS_DIR = join(INSIGHTS_DIR, "facets");
export const REPORT_FILE = join(INSIGHTS_DIR, "report.html");

// ─── Types ───────────────────────────────────────────────────────────────────

export interface SessionMetadata {
  sessionId: string;
  sessionFile: string;
  /** Last segment of cwd, e.g. "tiqet_backend" */
  project: string;
  cwd: string;
  startTime: Date;
  endTime: Date;
  durationMinutes: number;
  userMessageCount: number;
  /** Assistant turns that completed (not aborted/error) */
  assistantTurnCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalCostUsd: number;
  toolCounts: Record<string, number>;
  toolErrors: number;
  /** How many times the user pressed Escape mid-generation (stopReason=aborted) */
  userInterruptions: number;
  /** Turns that ended with stopReason=error */
  errorTurns: number;
  /** e.g. ["amazon-bedrock/global.anthropic.claude-sonnet-4-6"] */
  modelsUsed: string[];
  modelSwitches: number;
  thinkingUsed: boolean;
  compactionCount: number;
  hasBranching: boolean;
  extensionActivity: boolean;
  /** First 300 chars of the first user message */
  firstPrompt: string;
  /** Files touched via write/edit tool calls */
  filesTouched: string[];
  /** Formatted conversation text for LLM analysis */
  transcript: string;
}

// ─── Internal JSONL types ─────────────────────────────────────────────────────

type ContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "thinking"; thinking: string }
  | { type: "toolCall"; id: string; name: string; arguments: Record<string, unknown> };

interface RawMessage {
  role: "user" | "assistant" | "toolResult";
  content?: string | ContentBlock[];
  usage?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    totalTokens: number;
    cost: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
  };
  model?: string;
  provider?: string;
  stopReason?: "stop" | "length" | "toolUse" | "error" | "aborted";
  toolName?: string;
  isError?: boolean;
}

interface SessionEntry {
  type: string;
  id: string;
  parentId?: string | null;
  timestamp?: string;
  message?: RawMessage;
  provider?: string;
  modelId?: string;
  thinkingLevel?: string;
  summary?: string;
  tokensBefore?: number;
  customType?: string;
  data?: unknown;
}

interface SessionHeader {
  type: "session";
  version: number;
  id: string;
  timestamp: string;
  cwd: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getText(content: string | ContentBlock[] | undefined): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  return content
    .filter((c): c is { type: "text"; text: string } => c.type === "text")
    .map((c) => c.text)
    .join("");
}

/**
 * Reconstruct the "main" conversation path through a potentially branched tree.
 * Finds all leaf entries (no children), picks the most recent one, walks up to root.
 */
function buildMainPath(entries: SessionEntry[]): SessionEntry[] {
  if (entries.length === 0) return [];

  const childrenOf = new Map<string | null, SessionEntry[]>();
  const byId = new Map<string, SessionEntry>();

  for (const e of entries) {
    const pid = e.parentId ?? null;
    if (!childrenOf.has(pid)) childrenOf.set(pid, []);
    childrenOf.get(pid)!.push(e);
    byId.set(e.id, e);
  }

  // Find leaves (entries with no children)
  const leaves = entries.filter((e) => !childrenOf.get(e.id)?.length);
  if (leaves.length === 0) return entries;

  // Pick most recent leaf
  const leaf = leaves.slice().sort((a, b) => {
    const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
    const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
    return tb - ta;
  })[0];

  // Walk up to root
  const path: SessionEntry[] = [];
  const seen = new Set<string>();
  let cur: SessionEntry | undefined = leaf;
  while (cur && !seen.has(cur.id)) {
    path.unshift(cur);
    seen.add(cur.id);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return path;
}

const MAX_TRANSCRIPT_CHARS = 24_000;
const MAX_USER_MSG_CHARS = 500;
const MAX_ASST_TEXT_CHARS = 600;

function buildTranscript(mainPath: SessionEntry[]): string {
  const parts: string[] = [];

  for (const entry of mainPath) {
    if (entry.type !== "message" || !entry.message) continue;
    const msg = entry.message;

    if (msg.role === "user") {
      const text = getText(msg.content).trim();
      if (text) parts.push(`User: ${text.slice(0, MAX_USER_MSG_CHARS)}`);
    } else if (msg.role === "assistant") {
      if (msg.stopReason === "aborted") {
        parts.push("[Turn interrupted by user]");
        continue;
      }
      if (msg.stopReason === "error") {
        parts.push("[Turn ended with error]");
        continue;
      }

      const content = Array.isArray(msg.content) ? (msg.content as ContentBlock[]) : [];
      const textOut = content
        .filter((c): c is { type: "text"; text: string } => c.type === "text")
        .map((c) => c.text)
        .join("");
      const toolNames = [
        ...new Set(
          content
            .filter(
              (c): c is { type: "toolCall"; name: string; id: string; arguments: Record<string, unknown> } =>
                c.type === "toolCall",
            )
            .map((c) => c.name),
        ),
      ];

      if (textOut.trim()) parts.push(`Assistant: ${textOut.trim().slice(0, MAX_ASST_TEXT_CHARS)}`);
      if (toolNames.length) parts.push(`[Used: ${toolNames.join(", ")}]`);
    }
  }

  const full = parts.join("\n\n");
  if (full.length <= MAX_TRANSCRIPT_CHARS) return full;

  // Keep first half + last half when truncating
  const half = MAX_TRANSCRIPT_CHARS / 2;
  return full.slice(0, half) + "\n\n[... transcript truncated ...]\n\n" + full.slice(-half);
}

// ─── Core parsing ─────────────────────────────────────────────────────────────

async function parseSessionFile(
  filePath: string,
): Promise<SessionMetadata | null> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch {
    return null;
  }

  const lines = raw.trim().split("\n").filter((l) => l.trim());
  if (lines.length < 2) return null;

  let header: SessionHeader;
  try {
    header = JSON.parse(lines[0]);
  } catch {
    return null;
  }
  if (header.type !== "session") return null;

  const entries: SessionEntry[] = [];
  for (const line of lines.slice(1)) {
    try {
      entries.push(JSON.parse(line));
    } catch {
      // skip malformed lines
    }
  }

  const mainPath = buildMainPath(entries);

  const userMessages = mainPath.filter(
    (e) => e.type === "message" && e.message?.role === "user",
  );
  const assistantMessages = mainPath.filter(
    (e) => e.type === "message" && e.message?.role === "assistant",
  );
  const toolResultMessages = mainPath.filter(
    (e) => e.type === "message" && e.message?.role === "toolResult",
  );

  // Filter: at least 2 user messages
  if (userMessages.length < 2) return null;

  // Compute time range
  const startTime = new Date(header.timestamp);
  const allTs = mainPath
    .map((e) => (e.timestamp ? new Date(e.timestamp).getTime() : 0))
    .filter((t) => t > 0);
  const endTs = allTs.length > 0 ? Math.max(...allTs) : startTime.getTime();
  const endTime = new Date(endTs);
  const durationMinutes = (endTs - startTime.getTime()) / 60_000;

  // Filter: at least 1 minute
  if (durationMinutes < 1) return null;

  // Token & cost aggregation
  let inputTokens = 0, outputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0, totalCostUsd = 0;
  for (const e of assistantMessages) {
    const u = e.message?.usage;
    if (!u) continue;
    inputTokens += u.input ?? 0;
    outputTokens += u.output ?? 0;
    cacheReadTokens += u.cacheRead ?? 0;
    cacheWriteTokens += u.cacheWrite ?? 0;
    totalCostUsd += u.cost?.total ?? 0;
  }

  // Tool counts (from toolCall content blocks in assistant messages)
  const toolCounts: Record<string, number> = {};
  for (const e of assistantMessages) {
    const content = Array.isArray(e.message?.content) ? (e.message!.content as ContentBlock[]) : [];
    for (const c of content) {
      if (c.type === "toolCall" && c.name) {
        toolCounts[c.name] = (toolCounts[c.name] ?? 0) + 1;
      }
    }
  }

  const toolErrors = toolResultMessages.filter((e) => e.message?.isError).length;
  const userInterruptions = assistantMessages.filter((e) => e.message?.stopReason === "aborted").length;
  const errorTurns = assistantMessages.filter((e) => e.message?.stopReason === "error").length;

  // Models used
  const modelsSet = new Set<string>();
  for (const e of assistantMessages) {
    const m = e.message;
    if (m?.provider && m?.model) modelsSet.add(`${m.provider}/${m.model}`);
  }

  const modelSwitches = mainPath.filter((e) => e.type === "model_change").length;

  const thinkingUsed = assistantMessages.some((e) => {
    const content = Array.isArray(e.message?.content) ? (e.message!.content as ContentBlock[]) : [];
    return content.some((c) => c.type === "thinking");
  });

  const compactionCount = mainPath.filter((e) => e.type === "compaction").length;
  const hasBranching = entries.some((e) => e.type === "branch_summary");
  const extensionActivity = entries.some((e) => e.type === "custom" || e.type === "custom_message");

  const firstPrompt = userMessages[0]
    ? getText(userMessages[0].message!.content).trim().slice(0, 300)
    : "";

  // Files touched (write/edit tool calls)
  const filesTouched: string[] = [];
  for (const e of assistantMessages) {
    const content = Array.isArray(e.message?.content) ? (e.message!.content as ContentBlock[]) : [];
    for (const c of content) {
      if (
        c.type === "toolCall" &&
        (c.name === "write" || c.name === "edit") &&
        typeof c.arguments?.path === "string" &&
        !filesTouched.includes(c.arguments.path as string)
      ) {
        filesTouched.push(c.arguments.path as string);
      }
    }
  }

  // Project name from cwd
  const cwdStr = (header.cwd ?? "").replace(/\\/g, "/");
  const cwdParts = cwdStr.split("/").filter(Boolean);
  const project = cwdParts[cwdParts.length - 1] ?? filePath;

  const assistantTurnCount = assistantMessages.filter(
    (e) => e.message?.stopReason !== "aborted" && e.message?.stopReason !== "error",
  ).length;

  return {
    sessionId: header.id,
    sessionFile: filePath,
    project,
    cwd: header.cwd ?? "",
    startTime,
    endTime,
    durationMinutes,
    userMessageCount: userMessages.length,
    assistantTurnCount,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalCostUsd,
    toolCounts,
    toolErrors,
    userInterruptions,
    errorTurns,
    modelsUsed: Array.from(modelsSet),
    modelSwitches,
    thinkingUsed,
    compactionCount,
    hasBranching,
    extensionActivity,
    firstPrompt,
    filesTouched,
    transcript: buildTranscript(mainPath),
  };
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Load all qualifying sessions from ~/.pi/agent/sessions/.
 * Filters out Zone.Identifier files, sessions < 2 user messages, sessions < 1 minute.
 * Returns sessions sorted by start time (ascending).
 */
export async function loadAllSessions(sessionsDir = SESSIONS_DIR): Promise<SessionMetadata[]> {
  let projectDirs: string[];
  try {
    projectDirs = await readdir(sessionsDir);
  } catch {
    return [];
  }

  const results: SessionMetadata[] = [];

  for (const projectDir of projectDirs) {
    const projectPath = join(sessionsDir, projectDir);

    let isDir = false;
    try {
      isDir = (await stat(projectPath)).isDirectory();
    } catch {
      continue;
    }
    if (!isDir) continue;

    let files: string[];
    try {
      files = await readdir(projectPath);
    } catch {
      continue;
    }

    for (const file of files) {
      if (file.includes(":Zone.Identifier")) continue;
      if (!file.endsWith(".jsonl")) continue;

      const meta = await parseSessionFile(join(projectPath, file));
      if (meta) results.push(meta);
    }
  }

  results.sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
  return results;
}
