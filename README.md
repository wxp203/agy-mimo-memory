# agy-mimo-memory

**English** | [简体中文](./README.zh-CN.md)

Persistent multi-tier memory plugin for **Google Antigravity**, ported from [XiaomiMiMo/MiMo-Code](https://github.com/XiaomiMiMo/MiMo-Code)'s memory architecture.

- **Zero external dependencies** — runs natively on Node.js 22.5+ (`node:sqlite` FTS5 + native TypeScript execution).
- **Direct reuse of MiMo-Code core algorithms** — CJK unigram isolation & snippet restoration, OR-join BM25 ranking with relative score floor, path guard, write gate, and 11-section checkpoint templates.
- **Native Antigravity integration** — Stdio MCP server (`mimo_memory` + `mimo_history` over native `transcript.jsonl`), prefix-cache-friendly `rules/AGENTS.md`, `SessionStart` + `PreToolUse` lifecycle hooks, `checkpoint-writer` subagent, and `checkpoint` / `dream` / `distill` / `memory-search` skills.

## Requirements

- **Node.js >= 22.6** (with built-in `node:sqlite` and native TypeScript stripping; tested on Node.js 26)
- **Google Antigravity**

## Installation

Clone directly into your Antigravity global plugins directory:

```bash
# macOS / Linux
git clone https://github.com/wxp203/agy-mimo-memory.git ~/.gemini/config/plugins/agy-mimo-memory

# Windows (PowerShell)
git clone https://github.com/wxp203/agy-mimo-memory.git "$env:USERPROFILE\.gemini\config\plugins\agy-mimo-memory"
```

Antigravity discovers the plugin automatically on the next turn (or after refreshing/restarting the desktop UI).

## Architecture

| Layer | Implementation |
| :--- | :--- |
| **Memory Tree** | `<PLUGIN_DATA>/memory/` (`global/MEMORY.md`, `projects/<pid>/MEMORY.md`, `sessions/<sid>/checkpoint.md`, `sessions/<sid>/notes.md`, `sessions/<sid>/tasks/<tid>/progress.md`, plus opt-in Claude Code `~/.claude/projects/<slug>/memory/*.md`) |
| **FTS5 BM25 Search** | Direct port of MiMo-Code's `search-text.ts`, `fts-query.ts`, `reconcile.ts`, `paths.ts`, and CJK-unigram FTS5 triggers on `node:sqlite`. |
| **Raw Trajectory Recall** | Lazily indexes Antigravity's native `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl` files and exposes `mimo_history` (`search`, `around`, `get`). |
| **Prefix-Cache-Friendly Injection** | Static `rules/AGENTS.md` + `SessionStart` hook injecting real `<memoryRoot>`, `<project_id>`, `<session_id>`, and populated `MEMORY.md` / `global/MEMORY.md`. |
| **Write Guard** | `PreToolUse` hook enforcing valid scopes, reserved `tasks/` paths, and `memory.disable_write`. |
| **Workflows & Subagents** | `agents/checkpoint-writer.md` + skills `checkpoint`, `dream`, `distill`, `memory-search`. |

## Configuration

Optional `<PLUGIN_DATA>/config.json`:

```json
{
  "memory": {
    "disable_write": false,
    "cc_index": false
  },
  "checkpoint": {
    "memory_reconcile_on_search": true,
    "memory_search_score_floor": 0.15
  }
}
```

## Testing

```bash
node tests/e2e.test.mjs
```

## License

MIT — see [LICENSE](./LICENSE). Core memory algorithms and prompts are adapted from [XiaomiMiMo/MiMo-Code](https://github.com/XiaomiMiMo/MiMo-Code).
