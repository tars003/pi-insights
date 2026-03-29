/**
 * report.ts — Self-contained HTML report renderer.
 *
 * Generates a single HTML file with inline CSS and minimal JS (click-to-copy).
 * No external dependencies — works fully offline.
 */

import type { SessionMetadata } from "./parser";
import type { SessionFacets } from "./facets";
import type { InsightsReport } from "./analysis";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function esc(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Render **bold** markdown to <strong> tags */
function md(s: string): string {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\n\n/g, "</p><p>")
    .replace(/\n/g, "<br>");
}

function fmt(n: number, decimals = 0): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
}

function fmtHours(h: number): string {
  if (h >= 1) return `${h.toFixed(1)}h`;
  return `${Math.round(h * 60)}m`;
}

function barChart(
  items: { name: string; count: number }[],
  maxCount: number,
  color = "#6366f1",
): string {
  if (items.length === 0) return "<p class='muted'>No data</p>";
  return items
    .map(({ name, count }) => {
      const pct = maxCount > 0 ? Math.max(2, Math.round((count / maxCount) * 100)) : 2;
      const label = name.replace(/^.*\//, "").slice(0, 28); // strip provider prefix for models
      return `<div class="bar-row">
  <div class="bar-label">${esc(label)}</div>
  <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${color}"></div></div>
  <div class="bar-value">${fmt(count)}</div>
</div>`;
    })
    .join("\n");
}

function modelShortName(m: string): string {
  // "amazon-bedrock/global.anthropic.claude-sonnet-4-6" → "claude-sonnet-4-6"
  // "google-antigravity/claude-sonnet-4-5-thinking" → "claude-sonnet-4-5-thinking"
  const parts = m.split("/");
  const modelId = parts[parts.length - 1];
  // Strip AWS ARN-style prefix like "global.anthropic."
  return modelId.replace(/^[a-z-]+\.[a-z-]+\./, "");
}

function providerTag(m: string): string {
  const p = m.split("/")[0];
  const map: Record<string, string> = {
    "amazon-bedrock": "bedrock",
    "google-antigravity": "google",
    "azure-openai-responses": "azure",
    "anthropic": "anthropic",
    "openai": "openai",
  };
  return map[p] ?? p;
}

const OUTCOME_COLORS: Record<string, string> = {
  fully_achieved: "#22c55e",
  mostly_achieved: "#86efac",
  partially_achieved: "#f59e0b",
  not_achieved: "#ef4444",
  unclear_from_transcript: "#64748b",
};

// ─── Section renderers ────────────────────────────────────────────────────────

function renderStats(r: InsightsReport): string {
  const s = r.stats;
  const totalTokens = s.totalInputTokens + s.totalOutputTokens;
  return `
<div class="section">
  <div class="section-title">By the Numbers</div>
  <div class="stats-grid">
    <div class="stat-card">
      <div class="stat-value">${fmt(s.totalSessions)}</div>
      <div class="stat-label">Sessions</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">${fmtHours(s.totalHours)}</div>
      <div class="stat-label">Total Time</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">${fmt(s.totalMessages)}</div>
      <div class="stat-label">Messages</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">$${fmt(s.totalCostUsd, 2)}</div>
      <div class="stat-label">Total Cost</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">${fmtTokens(totalTokens)}</div>
      <div class="stat-label">Tokens Used</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">${fmt(s.activeDays)}</div>
      <div class="stat-label">Active Days</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">$${fmt(s.avgCostPerSession, 2)}</div>
      <div class="stat-label">Avg Cost / Session</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">${fmtTokens(s.totalCacheReadTokens)}</div>
      <div class="stat-label">Cache Hits</div>
    </div>
  </div>
</div>`;
}

function renderUsageCharts(r: InsightsReport): string {
  const s = r.stats;
  const maxTool = s.topTools[0]?.count ?? 1;

  // Model usage — show short names
  const modelItems = s.modelUsage.slice(0, 8).map((m) => ({
    name: modelShortName(m.model),
    count: m.sessions,
  }));
  const maxModel = modelItems[0]?.count ?? 1;

  // Outcome distribution bar
  const outcomeTotal = Object.values(s.outcomes).reduce((a, b) => a + b, 0);
  const outcomeBar = Object.entries(s.outcomes)
    .sort(([, a], [, b]) => b - a)
    .map(([k, v]) => {
      const pct = outcomeTotal > 0 ? (v / outcomeTotal) * 100 : 0;
      const color = OUTCOME_COLORS[k] ?? "#64748b";
      return `<div title="${esc(k)}: ${v}" style="width:${pct.toFixed(1)}%;background:${color};height:100%"></div>`;
    })
    .join("");

  const outcomeLegend = Object.entries(s.outcomes)
    .sort(([, a], [, b]) => b - a)
    .map(([k, v]) => {
      const color = OUTCOME_COLORS[k] ?? "#64748b";
      const label = k.replace(/_/g, " ");
      return `<span style="color:${color};font-size:12px;margin-right:12px">● ${esc(label)}: ${v}</span>`;
    })
    .join("");

  return `
<div class="section">
  <div class="section-title">How You Used pi</div>
  <div class="two-col">
    <div class="card">
      <div class="chart-title">Top Tools</div>
      <div class="bar-chart">${barChart(s.topTools, maxTool, "#6366f1")}</div>
    </div>
    <div class="card">
      <div class="chart-title">Models Used <span class="muted">(sessions)</span></div>
      <div class="bar-chart">${barChart(modelItems, maxModel, "#a855f7")}</div>
    </div>
  </div>
  <div class="card" style="margin-top:16px">
    <div class="chart-title">Session Outcomes</div>
    <div style="background:#1e293b;border-radius:6px;height:16px;display:flex;overflow:hidden;margin:12px 0">${outcomeBar}</div>
    <div>${outcomeLegend}</div>
  </div>
</div>`;
}

function renderProjectAreas(r: InsightsReport): string {
  const areas = r.projectAreas?.areas ?? [];
  if (areas.length === 0) return "";
  const cards = areas
    .map(
      (a) => `
<div class="area-card">
  <div class="area-name">${esc(a.name)}</div>
  <div class="area-count">${a.session_count} session${a.session_count !== 1 ? "s" : ""}</div>
  <div class="area-desc">${esc(a.description)}</div>
</div>`,
    )
    .join("");
  return `
<div class="section">
  <div class="section-title">Project Areas</div>
  <div class="areas-grid">${cards}</div>
</div>`;
}

function renderInteractionStyle(r: InsightsReport): string {
  const s = r.interactionStyle;
  if (!s?.narrative) return "";
  const paras = md(s.narrative)
    .split("</p><p>")
    .map((p) => `<p>${p.replace(/^<p>/, "").replace(/<\/p>$/, "")}</p>`)
    .join("\n");
  return `
<div class="section">
  <div class="section-title">Your Interaction Style</div>
  <div class="card">
    <div class="narrative">${paras}</div>
    ${
      s.key_pattern
        ? `<div class="key-pattern"><span class="tag">Key Pattern</span> <span class="muted">${esc(s.key_pattern)}</span></div>`
        : ""
    }
  </div>
</div>`;
}

function renderWhatWorks(r: InsightsReport): string {
  const w = r.whatWorks;
  if (!w?.impressive_workflows?.length) return "";
  const workflows = w.impressive_workflows
    .map(
      (wf) => `
<div class="workflow-card">
  <div class="workflow-title">${esc(wf.title)}</div>
  <div class="workflow-desc">${esc(wf.description)}</div>
</div>`,
    )
    .join("");
  return `
<div class="section">
  <div class="section-title">What's Working Well</div>
  <div class="card">
    ${w.intro ? `<p class="section-intro">${esc(w.intro)}</p>` : ""}
    ${workflows}
  </div>
</div>`;
}

function renderFriction(r: InsightsReport): string {
  const f = r.friction;
  if (!f?.categories?.length) return "";
  const cats = f.categories
    .map(
      (cat) => `
<div class="friction-category">
  <div class="friction-name">⚡ ${esc(cat.category)}</div>
  <div class="friction-desc">${esc(cat.description)}</div>
  <ul class="friction-examples">
    ${(cat.examples ?? []).map((ex) => `<li>${esc(ex)}</li>`).join("")}
  </ul>
</div>`,
    )
    .join("");
  return `
<div class="section">
  <div class="section-title">Where Friction Occurs</div>
  <div class="card">
    ${f.intro ? `<p class="section-intro">${esc(f.intro)}</p>` : ""}
    ${cats}
  </div>
</div>`;
}

function renderSuggestions(r: InsightsReport): string {
  const s = r.suggestions;
  if (!s) return "";

  const workflowNotes = (s.workflow_notes ?? [])
    .map(
      (n) => `
<div class="suggestion-card">
  <div class="suggestion-tag">Workflow Instruction</div>
  <div class="suggestion-title">${esc(n.addition)}</div>
  <div class="suggestion-desc">${esc(n.why)}</div>
  <div class="copyable" role="button" tabindex="0">${esc(n.prompt_scaffold)}</div>
</div>`,
    )
    .join("");

  const features = (s.features_to_try ?? [])
    .map(
      (f) => `
<div class="suggestion-card">
  <div class="suggestion-tag" style="color:#a855f7">${esc(f.feature)}</div>
  <div class="suggestion-title">${esc(f.one_liner)}</div>
  <div class="suggestion-desc">${esc(f.why_for_you)}</div>
  <div class="copyable" role="button" tabindex="0">${esc(f.example_code)}</div>
</div>`,
    )
    .join("");

  const patterns = (s.usage_patterns ?? [])
    .map(
      (p) => `
<div class="suggestion-card">
  <div class="suggestion-tag" style="color:#22c55e">Usage Pattern</div>
  <div class="suggestion-title">${esc(p.title)}</div>
  <div class="suggestion-desc">${esc(p.detail)}</div>
  <div class="copyable" role="button" tabindex="0">${esc(p.copyable_prompt)}</div>
</div>`,
    )
    .join("");

  return `
<div class="section">
  <div class="section-title">Suggestions &amp; Improvements</div>
  ${workflowNotes
    ? `<div class="subsection-title">Workflow Instructions to Codify</div>${workflowNotes}`
    : ""}
  ${features
    ? `<div class="subsection-title" style="margin-top:24px">Pi Features to Explore</div>${features}`
    : ""}
  ${patterns
    ? `<div class="subsection-title" style="margin-top:24px">Usage Patterns to Adopt</div>${patterns}`
    : ""}
</div>`;
}

function renderHorizon(r: InsightsReport): string {
  const h = r.onTheHorizon;
  if (!h?.opportunities?.length) return "";
  const opps = h.opportunities
    .map(
      (o) => `
<div class="horizon-card">
  <div class="horizon-title">${esc(o.title)}</div>
  <div class="horizon-possible">${esc(o.whats_possible)}</div>
  <div class="horizon-how">${esc(o.how_to_try)}</div>
  <div class="copyable" role="button" tabindex="0">${esc(o.copyable_prompt)}</div>
</div>`,
    )
    .join("");
  return `
<div class="section">
  <div class="section-title">On the Horizon</div>
  ${h.intro ? `<p class="section-intro" style="margin-bottom:20px">${esc(h.intro)}</p>` : ""}
  ${opps}
</div>`;
}

function renderFunEnding(r: InsightsReport): string {
  const f = r.funEnding;
  if (!f?.headline) return "";
  return `
<div class="section">
  <div class="section-title">Memorable Moment</div>
  <div class="fun-card">
    <div class="fun-headline">"${esc(f.headline)}"</div>
    ${f.detail ? `<div class="fun-detail">${esc(f.detail)}</div>` : ""}
  </div>
</div>`;
}

function renderAtAGlance(r: InsightsReport): string {
  const a = r.atAGlance;
  if (!a) return "";
  return `
<div class="section">
  <div class="section-title">At a Glance</div>
  <div class="ata-grid">
    <div class="ata-card ata-green">
      <div class="ata-title">✓ What's Working</div>
      <div class="ata-body">${esc(a.whats_working)}</div>
    </div>
    <div class="ata-card ata-orange">
      <div class="ata-title">⚡ What's Hindering You</div>
      <div class="ata-body">${esc(a.whats_hindering)}</div>
    </div>
    <div class="ata-card ata-indigo">
      <div class="ata-title">→ Quick Wins</div>
      <div class="ata-body">${esc(a.quick_wins)}</div>
    </div>
    <div class="ata-card ata-purple">
      <div class="ata-title">◈ Ambitious Workflows</div>
      <div class="ata-body">${esc(a.ambitious_workflows)}</div>
    </div>
  </div>
</div>`;
}

// ─── CSS ──────────────────────────────────────────────────────────────────────

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{background:#0f1117;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;font-size:15px;line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:#6366f1;text-decoration:none}
strong{color:#f1f5f9;font-weight:600}
.container{max-width:940px;margin:0 auto;padding:48px 24px 80px}

/* Header */
header{margin-bottom:56px}
.logo{font-size:11px;font-weight:700;color:#6366f1;letter-spacing:.12em;text-transform:uppercase;margin-bottom:10px}
h1{font-size:34px;font-weight:700;color:#f8fafc;margin-bottom:6px;letter-spacing:-.02em}
.subtitle{color:#64748b;font-size:14px}

/* Sections */
.section{margin-bottom:52px}
.section-title{font-size:11px;font-weight:700;color:#6366f1;text-transform:uppercase;letter-spacing:.1em;margin-bottom:20px}
.subsection-title{font-size:11px;font-weight:600;color:#94a3b8;text-transform:uppercase;letter-spacing:.06em;margin-bottom:14px}
.section-intro{font-size:13px;color:#64748b;margin-bottom:20px;line-height:1.6}
.muted{color:#64748b}

/* Cards */
.card{background:#161b27;border:1px solid #252d3d;border-radius:12px;padding:24px}
.chart-title{font-size:13px;font-weight:600;color:#e2e8f0;margin-bottom:16px}

/* Stats grid */
.stats-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px}
.stat-card{background:#161b27;border:1px solid #252d3d;border-radius:12px;padding:20px}
.stat-value{font-size:26px;font-weight:700;color:#f8fafc;margin-bottom:4px;letter-spacing:-.02em}
.stat-label{font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:.05em}

/* At-a-glance */
.ata-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.ata-card{background:#161b27;border:1px solid #252d3d;border-radius:12px;padding:22px}
.ata-title{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px}
.ata-body{font-size:13px;color:#94a3b8;line-height:1.65}
.ata-green .ata-title{color:#22c55e}
.ata-orange .ata-title{color:#f59e0b}
.ata-indigo .ata-title{color:#6366f1}
.ata-purple .ata-title{color:#a855f7}

/* Two-col */
.two-col{display:grid;grid-template-columns:1fr 1fr;gap:14px}

/* Bar chart */
.bar-chart{display:flex;flex-direction:column;gap:9px}
.bar-row{display:flex;align-items:center;gap:10px}
.bar-label{min-width:130px;max-width:130px;font-size:12px;color:#94a3b8;text-align:right;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.bar-track{flex:1;background:#1e293b;border-radius:4px;height:7px;overflow:hidden}
.bar-fill{height:100%;border-radius:4px;transition:width .3s}
.bar-value{min-width:36px;font-size:12px;color:#64748b;text-align:right}

/* Project areas */
.areas-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}
.area-card{background:#161b27;border:1px solid #252d3d;border-radius:12px;padding:20px}
.area-name{font-weight:600;color:#f1f5f9;margin-bottom:4px;font-size:14px}
.area-count{font-size:11px;color:#6366f1;margin-bottom:8px;font-weight:600;letter-spacing:.04em;text-transform:uppercase}
.area-desc{font-size:13px;color:#94a3b8;line-height:1.55}

/* Interaction style */
.narrative p{margin-bottom:12px;font-size:14px;color:#94a3b8;line-height:1.7}
.narrative p:last-child{margin-bottom:0}
.key-pattern{margin-top:18px;padding-top:18px;border-top:1px solid #252d3d;font-size:13px}
.tag{display:inline-block;background:#1e293b;color:#6366f1;border:1px solid #2a3349;border-radius:4px;padding:2px 8px;font-size:11px;font-weight:700;letter-spacing:.04em;margin-right:8px}

/* Workflow cards */
.workflow-card{padding:18px 0;border-bottom:1px solid #252d3d}
.workflow-card:last-child{border-bottom:none}
.workflow-title{font-weight:600;color:#f1f5f9;margin-bottom:5px;font-size:14px}
.workflow-desc{font-size:13px;color:#94a3b8;line-height:1.55}

/* Friction */
.friction-category{padding:18px 0;border-bottom:1px solid #252d3d}
.friction-category:last-child{border-bottom:none}
.friction-name{font-weight:600;color:#f59e0b;margin-bottom:5px;font-size:14px}
.friction-desc{font-size:13px;color:#94a3b8;margin-bottom:10px;line-height:1.55}
.friction-examples{list-style:none;display:flex;flex-direction:column;gap:4px}
.friction-examples li{font-size:12px;color:#64748b;padding-left:14px;position:relative;line-height:1.5}
.friction-examples li::before{content:"→";position:absolute;left:0;color:#334155}

/* Suggestion cards */
.suggestion-card{background:#161b27;border:1px solid #252d3d;border-radius:10px;padding:18px;margin-bottom:10px}
.suggestion-tag{font-size:11px;font-weight:700;color:#6366f1;text-transform:uppercase;letter-spacing:.06em;margin-bottom:5px}
.suggestion-title{font-weight:600;color:#f1f5f9;margin-bottom:6px;font-size:14px}
.suggestion-desc{font-size:13px;color:#94a3b8;margin-bottom:12px;line-height:1.55}
.copyable{background:#0a0e18;border:1px solid #252d3d;border-radius:6px;padding:10px 14px;font-family:'JetBrains Mono','Fira Code','Cascadia Code',monospace;font-size:12px;color:#a78bfa;cursor:pointer;white-space:pre-wrap;word-break:break-word;line-height:1.5;transition:border-color .15s}
.copyable:hover{border-color:#6366f1}
.copyable:active{border-color:#818cf8}

/* Horizon */
.horizon-card{background:#161b27;border:1px solid #252d3d;border-radius:12px;padding:24px;margin-bottom:12px}
.horizon-title{font-weight:700;color:#f1f5f9;font-size:16px;margin-bottom:8px}
.horizon-possible{font-size:13px;color:#94a3b8;margin-bottom:10px;line-height:1.6}
.horizon-how{font-size:13px;color:#818cf8;margin-bottom:14px;line-height:1.5}

/* Fun ending */
.fun-card{background:linear-gradient(135deg,#161b27 0%,#1a1527 100%);border:1px solid #2d2050;border-radius:14px;padding:36px;text-align:center}
.fun-headline{font-size:19px;font-weight:700;color:#f1f5f9;margin-bottom:12px;line-height:1.4}
.fun-detail{font-size:14px;color:#94a3b8;line-height:1.6}

/* Footer */
footer{margin-top:64px;padding-top:24px;border-top:1px solid #1e293b;text-align:center;color:#374151;font-size:12px}

/* Responsive */
@media(max-width:640px){
  .two-col,.ata-grid{grid-template-columns:1fr}
  .stats-grid{grid-template-columns:repeat(2,1fr)}
  h1{font-size:26px}
}
`;

// ─── JS ────────────────────────────────────────────────────────────────────────

const JS = `
document.querySelectorAll('.copyable').forEach(el=>{
  el.addEventListener('click',()=>{
    const text = el.textContent || '';
    navigator.clipboard.writeText(text).then(()=>{
      const prev = el.style.borderColor;
      el.style.borderColor='#22c55e';
      el.style.color='#4ade80';
      setTimeout(()=>{el.style.borderColor=prev;el.style.color='';},900);
    }).catch(()=>{});
  });
  el.setAttribute('title','Click to copy');
});
`;

// ─── Public API ───────────────────────────────────────────────────────────────

export function renderReport(
  sessions: SessionMetadata[],
  _facets: Map<string, SessionFacets>,
  insights: InsightsReport,
): string {
  const s = insights.stats;
  const reportDate = new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const dateRange =
    s.dateRange.start !== "N/A"
      ? `${s.dateRange.start} – ${s.dateRange.end}`
      : "No data";

  const body = [
    renderAtAGlance(insights),
    renderStats(insights),
    renderUsageCharts(insights),
    renderProjectAreas(insights),
    renderInteractionStyle(insights),
    renderWhatWorks(insights),
    renderFriction(insights),
    renderSuggestions(insights),
    renderHorizon(insights),
    renderFunEnding(insights),
  ].join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>pi Insights — ${esc(reportDate)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="container">

<header>
  <div class="logo">pi insights</div>
  <h1>Your Coding Session Report</h1>
  <p class="subtitle">${esc(dateRange)} · ${fmt(s.totalSessions)} sessions · ${fmtHours(s.totalHours)}</p>
</header>

${body}

<footer>Generated by pi-insights on ${esc(reportDate)}</footer>

</div>
<script>${JS}</script>
</body>
</html>`;
}
