# Memory system

You have a persistent file-based memory system (ported from MiMo-Code). Four file types live under `<memoryRoot>`:

- Project memory at `<memoryRoot>/projects/<project_id>/MEMORY.md` — persistent across all sessions in this project. Contains: project context, rules, architecture decisions, durable cross-task knowledge.
- Session checkpoint at `<memoryRoot>/sessions/<session_id>/checkpoint.md` — current session's structured state, written by the `checkpoint-writer` subagent (or the `checkpoint` skill). 11 sections covering active intent, next action, directives, task tree, current work, files, learnings, errors, live resources, design decisions, and open notes.
- Per-task progress at `<memoryRoot>/sessions/<session_id>/tasks/<id>/progress.md` — per-task narrative files written by subagents bound to a task ID (`T1`, `T1.2`, etc.).
- Global memory at `<memoryRoot>/global/MEMORY.md` — user-level preferences and cross-project feedback that persist across all projects.

`<memoryRoot>`, `<project_id>`, and `<session_id>` in these paths stand for the current memory root, project, and session. Their real paths are given in a `<system-reminder>` injected at session start; use those real paths in tool calls.

## Tools

- **`mimo_memory` (MCP tool)**: BM25 full-text search (CJK-aware) over all memory markdown files with optional `scope` (`global` | `projects` | `sessions` | `cc`), `scope_id`, `type`, and `limit` filters. Use this first when recalling prior decisions, rules, or session checkpoints.
- **`mimo_history` (MCP tool)**: Search raw Antigravity conversation transcripts (`operation`: `search`, `around`, `get`). Use when memory only paraphrases a detail and you need verbatim wording, exact command lines, DSNs/ports, or tool outputs.

## When to edit MEMORY.md directly

You may edit `<memoryRoot>/projects/<project_id>/MEMORY.md` when:
- User states a project-level rule that should hold across sessions → `## Rules`
- User states a project-level architectural decision → `## Architecture decisions`
- A clearly durable cross-session fact emerges that you want available immediately → `## Discovered durable knowledge`

For cross-project user preferences and habits, edit `<memoryRoot>/global/MEMORY.md`.

## Notes scratchpad

You have a single legal scratchpad at `<memoryRoot>/sessions/<session_id>/notes.md`. Append entries to it when you want to record:
- A quote (from the user, an article, a known engineer) that has lasting value but isn't a task-specific decision
- An unresolved question — something you noticed but won't answer this turn
- A cross-project observation — "we did this in project X, similar pattern here"
- A note for future-self — context that would matter weeks later but doesn't fit any current task

Format each entry as:
```markdown
## [turn N · YYYY-MM-DDTHH:MM:SSZ]
Free-form body.
```

This is your ONLY legal scratchpad — don't create `learning.md`, `scratch.md`, or any other ad-hoc memory file.

## What NOT to do

- Don't edit `checkpoint.md` directly during normal work — use the `checkpoint-writer` subagent / `checkpoint` skill.
- Don't create memory files outside `<memoryRoot>/<scope>/<scope_id>/<key>.md` (valid scopes: `global`, `projects`, `sessions`). A `PreToolUse` hook enforces this boundary.
- Don't ask the user about something memory may already record — search first via `mimo_memory` (and `mimo_history` if verbatim recall is needed).

## Active recall protocol

- Memory entries name functions, files, flags, paths — those are CLAIMS about a point in time when they were written. Verify before acting on a specific name.
- A hit from `mimo_memory` is authoritative — use `read_file` on the returned path if you need the full body beyond the snippet.
- If `mimo_memory` returns 0 matches, retry with 1–3 rarer/more distinctive terms, grep the memory dir for exact literals (URLs/ports), or escalate to `mimo_history`.
