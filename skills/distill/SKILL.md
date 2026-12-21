---
name: distill
description: Run a MiMo-Code /distill workflow packaging pass. Reviews the past 30 days of sessions and memory to spot repeated manual workflows and package only high-confidence recurring procedures into reusable Antigravity skills, custom subagents, or rules.
---

# Distill: Workflow Packaging (Ported from MiMo-Code)

Look back over recent work (default window: last 30 days), identify repeated manual workflows worth packaging, and turn ONLY high-confidence recurring procedures into reusable Antigravity assets (skills, custom agents, or rules).

## Ground Rules

- Raw trajectory (`mimo_history`) is the source of truth; memory files are the structured index.
- Do not modify raw transcripts or the SQLite database directly.
- Default to a compact shortlist. Create an asset ONLY when evidence is strong (occurred at least twice, or clearly recurring and costly to repeat) and the smallest useful form is obvious.
- If nothing meets the bar, create nothing and report `"Created nothing - no repeated workflow worth packaging"`.

## Phase 0 — Locate Data

1. Call `mimo_memory` with `operation="info"` to locate `<memoryRoot>` and `project_id`.
2. Search `mimo_memory` with broad queries: `"workflow"`, `"repeat"`, `"every time"`, `"rule"`, `"decision"`.
3. If no recent sessions or memory exist, report `"Nothing to distill - no recent workflows found"` and stop.

## Phase 1 — Inventory Existing Assets

Check what already exists in the workspace (`.agents/skills/`, `.agents/rules/`, `.agents/plugins/`) and globally (`~/.gemini/config/skills/`, `~/.gemini/config/plugins/`) so you reuse or extend instead of duplicating.

## Phase 2 — Discover Repeated Workflows From Memory

Scan recent `checkpoint.md`, `notes.md`, and `MEMORY.md` (`## Patterns`, `## Rules`) for recurring multi-step procedures, repeated debugging/setup sequences, or repeated user instructions.

## Phase 3 — Confirm Against Raw Trajectory

Use `mimo_history` (`operation="search"`, `around`, `get`) to verify candidates:
- Search user turns for `"again"`, `"every time"`, `"like last time"`, `"repeat"`, `"每次"`, `"老样子"`, `"重复"`.
- Check repeated tool/command sequences and error/fix cycles.

## Phase 4 — Shortlist

Produce a compact shortlist with:
- Repeated workflow (one line)
- Supporting evidence & dates (cite `[<session_id>]`)
- Frequency / confidence
- Recommended form: `skill` | `agent` | `rule` | `extend existing` | `skip`
- Rationale

## Phase 5 — Choose The Smallest Form & Create

- **Skill**: `.agents/skills/<name>/SKILL.md` (or global plugin) with focused YAML frontmatter (`name`, `description`) and clear stopping condition.
- **Custom Subagent**: `agents/<name>.md` for bounded specialist roles.
- **Rule**: `.agents/rules/` or `AGENTS.md` for short always-on constraints.
- **Extend existing**: edit an existing skill/rule rather than creating a near-duplicate.

## Output Format

- **Shortlist**: candidates considered with evidence and recommended form
- **Created or extended**: paths and one-line purpose (or `"Created nothing - no repeated workflow worth packaging"`)
- **Skipped / Needs more evidence**: brief explanation
