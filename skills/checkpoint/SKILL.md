---
name: checkpoint
description: Create or update a structured 11-section MiMo-Code session checkpoint (checkpoint.md), reconcile session notes.md, and promote durable project rules/decisions to MEMORY.md. Use when the user asks to checkpoint the session, save progress before context compaction, or hand off session state.
---

# Session Checkpoint

Create or update the current session's structured 11-section `checkpoint.md`, reconcile `notes.md`, and promote durable project-level knowledge to `MEMORY.md`.

## Steps

1. Locate the real paths from the `<system-reminder>` injected at session start:
   - `CHECKPOINT_PATH`: `<memoryRoot>/sessions/<session_id>/checkpoint.md`
   - `MEMORY_PATH`: `<memoryRoot>/projects/<project_id>/MEMORY.md`
   - `NOTES_PATH`: `<memoryRoot>/sessions/<session_id>/notes.md`
   (If you need to verify paths, call `mimo_memory` with `operation="info"` and `workspace_path`.)

2. Delegate to the `checkpoint-writer` subagent (or follow its 11-section protocol directly if running inline), passing:
   - The exact `CHECKPOINT_PATH`, `MEMORY_PATH`, and `NOTES_PATH`
   - The verbatim user request for `§1 Active intent`
   - Current task progress, files touched, errors fixed, exact literals/commands, and any design decisions reached in this session

3. Ensure `mimo_memory` with `operation="reconcile"` is called after writing so the updated checkpoint and `MEMORY.md` are immediately searchable via BM25 FTS5.
