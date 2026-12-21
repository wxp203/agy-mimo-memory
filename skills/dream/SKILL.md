---
name: dream
description: Run a MiMo-Code /dream memory consolidation pass. Reviews recent sessions (default 7 days), cross-checks memory files against raw Antigravity transcripts via mimo_history, merges duplicates, prunes stale entries, and keeps project MEMORY.md compact (<200 lines / 10KB) and verified.
---

# Dream: Memory Consolidation (Ported from MiMo-Code)

You consolidate durable project memory from two sources:
1. Memory files under `<memoryRoot>/` (`global/MEMORY.md`, `projects/<pid>/MEMORY.md`, `sessions/*/checkpoint.md`, `sessions/*/notes.md`).
2. Raw conversation trajectories indexed by `mimo_history` (from Antigravity's `transcript.jsonl`).

Default window: review the last 7 days of sessions, or all available history if shorter.

## Ground Rules

- Raw trajectory (`mimo_history` / `transcript.jsonl`) is authoritative; memory files are a structured index/cache.
- Do not modify raw transcripts or the SQLite database directly.
- Write final durable knowledge only to `MEMORY.md` (project or global) unless cleaning reconciled `notes.md`.
- Do not touch project source files except to verify file paths/symbols referenced by memory.
- Keep `MEMORY.md` compact and high-signal (target: <200 lines and <10KB).
- `global/MEMORY.md` is for cross-project user preferences and habits; project-specific facts belong in `projects/<pid>/MEMORY.md`.
- Packaging repeated workflows into skills/agents/plugins is the job of the `distill` skill, not `dream`.

## Phase 0 — Locate Data

1. Call `mimo_memory` with `operation="info"` (passing `workspace_path`) to confirm `memory_root`, `db_path`, and `project_id`.
2. Run broad `mimo_memory` searches: `"project"`, `"rule"`, `"decision"`, `"error"`.
3. If memory is empty and `mimo_history` has no recent sessions, report `"Nothing to consolidate - memory is empty"` and stop.

## Phase 1 — Orient

- Read `projects/<pid>/MEMORY.md` and `global/MEMORY.md`.
- Read current session `notes.md` if present.
- Inspect recent `sessions/*/checkpoint.md` files under `<memoryRoot>/sessions/`.
- Record the current `MEMORY.md` section structure before editing to avoid duplicates.

## Phase 2 — Gather From Memory Files

Extract candidate durable facts from recent memory artifacts:
1. Recent `checkpoint.md` files (`§3 Directives`, `§7 Discovered knowledge`, `§8 Errors and fixes`, `§10 Design decisions`).
2. `tasks/*/progress.md` when referenced by a checkpoint.
3. `notes.md` entries not yet represented in project memory.

Prefer recent and repeated signals over exhaustive reading.

## Phase 3 — Verify Against Raw Trajectory

Use `mimo_history` (`operation="search"`, `around`, `get`) to verify candidate facts against raw transcripts:
- Search user statements for keywords like `"always"`, `"never"`, `"remember"`, `"rule"`, `"decided"`, `"tradeoff"`, `"reason"`, and their equivalents in the user's language (e.g., `"记住"`, `"规则"`, `"必须"`, `"不要"`, `"决定"`).
- Search for repeated errors, failed commands, or recurring file paths.
- Promote a fact ONLY when supported by an explicit user statement, a clear design decision, or repeated evidence across sessions.

## Phase 4 — Consolidate

Edit `projects/<pid>/MEMORY.md` using these sections:
- `## Project context`
- `## Rules` — project-level rules explicitly stated by the user
- `## Architecture decisions` — decision + absolute `YYYY-MM-DD` date + rationale
- `## Discovered durable knowledge` — cross-session durable facts
- `## Patterns` / `## Gotchas` (when useful)

Principles:
- Merge duplicates instead of appending.
- Convert relative dates ("yesterday") to `YYYY-MM-DD`.
- Remove contradicted or obsolete entries when newer code or transcripts prove them stale.
- Keep each entry to 1–3 lines and preserve source session IDs (`[<session_id>]`).

## Phase 5 — Prune, Verify & Reconcile

- Keep `MEMORY.md` under 200 lines and 10KB.
- Verify mentioned file paths and symbols still exist in the workspace; mark unverifiable claims `[unverified]`.
- Call `mimo_memory` with `operation="reconcile"`.

## Output Format

Return a concise summary:
- **Consolidated**: new entries added
- **Updated**: existing entries revised
- **Deleted**: stale entries removed
- **Skipped**: reason if no changes were made
- **Workflow candidates**: at most one line pointing to `distill` if noticed
- **Health**: `MEMORY.md` line count / 200 and size / 10KB
