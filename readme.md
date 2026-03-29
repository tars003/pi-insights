# pi-insights

Analyze your [pi coding agent](https://shittycodingagent.ai) sessions and generate an interactive HTML report — like Claude Code's `/insights` but for pi.

![pi-insights report preview](https://via.placeholder.com/900x500/0f1117/6366f1?text=pi-insights+report)

## What it does

Runs a 6-stage analysis pipeline on your `~/.pi/agent/sessions/` data:

1. **Load & filter** sessions (≥2 user messages, ≥1 minute)
2. **Extract facets** per session via LLM — goal categories, outcomes, satisfaction, friction (cached to `~/.pi/insights/facets/`)
3. **Aggregate** statistics across all sessions
4. **Run 7 analysis prompts** — project areas, interaction style, what works, friction, suggestions, on the horizon, memorable moment
5. **Generate at-a-glance** executive summary
6. **Render** an interactive HTML report to `~/.pi/insights/report.html`

## Install

```bash
pi install git:github.com/tars003/pi-insights
```

Or to try without installing:

```bash
pi -e git:github.com/tars003/pi-insights
```

## Usage

In any pi session:

```
/insights
```

The command runs in the background with progress updates in the status bar. When complete, it prints the path to your report. Open it in any browser.

**First run**: analyzes all sessions (up to 50 new ones) — may take a few minutes depending on session count and model speed.

**Subsequent runs**: cached facets are reused — only new sessions are analyzed.

## What's in the report

| Section | What it shows |
|---|---|
| **At a Glance** | 4-part coaching summary: what's working, what's hindering, quick wins, ambitious workflows |
| **By the Numbers** | Sessions, hours, messages, cost, tokens, active days, cache hits |
| **How You Used pi** | Top tools bar chart, models used, session outcome distribution |
| **Project Areas** | AI-identified themes from your sessions with descriptions |
| **Interaction Style** | How you interact with pi — iteration speed, context habits, thinking mode usage |
| **What's Working Well** | 3 impressive workflows you've demonstrated |
| **Where Friction Occurs** | 3 friction categories with specific examples from your sessions |
| **Suggestions** | Workflow instructions to codify, pi features to explore, usage patterns to adopt (with copyable prompts) |
| **On the Horizon** | 3 ambitious workflows that become possible as models improve |
| **Memorable Moment** | A human, funny, or surprising highlight from your sessions |

All copyable prompts in the report are **click-to-copy**.

## Pi-specific insights

Beyond what Claude Code's `/insights` tracks, this report includes:

- **Exact cost per session** — tracked from pi's `usage.cost.total` field
- **Cache efficiency** — how many tokens were served from cache vs. billed fresh
- **Model diversity** — which providers and models you reach for across sessions
- **Thinking mode usage** — how often you use thinking mode and at what level
- **User interruptions** — how often you pressed Escape mid-generation (better granularity than CC's "interruptions")
- **Model switches** — mid-session model changes tracked via `model_change` entries

## Output paths

| Path | Purpose |
|---|---|
| `~/.pi/agent/sessions/` | Source session JSONL files (read-only) |
| `~/.pi/insights/facets/<session-id>.json` | Cached per-session facets |
| `~/.pi/insights/report.html` | Generated HTML report |

## Notes

- Uses your currently selected pi model for all LLM calls. A faster model (like a Haiku-class model) is more cost-effective for large session counts — switch with Ctrl+P before running.
- Sessions with fewer than 2 user messages or shorter than 1 minute are filtered out.
- Up to 50 new sessions are analyzed per run (cached sessions don't count toward this limit).
- All analysis runs locally through your configured API keys — your session data never leaves your machine beyond the normal API calls.

## License

MIT
