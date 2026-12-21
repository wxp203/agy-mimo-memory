---
name: memory-search
description: Query the agy-mimo-memory SQLite index database and raw Antigravity transcript.jsonl files directly for structured analysis when mimo_memory and mimo_history tools are insufficient (aggregating tool calls, counting recurring errors, filtering by time/session, or verifying execution chains).
---

# Memory Search: Direct SQLite & Trajectory Inspection (Ported from MiMo-Code)

Direct read-only access to the `agy-mimo-memory` SQLite index (`mimo-memory.db`) and Antigravity's native `transcript.jsonl` files for structured queries that text search alone cannot answer — aggregation, grouping by tool/session/time, and full execution chain verification.

## When to use

- You need to **aggregate or count** across sessions (e.g., "which tool fails most often?", "how many sessions touched file X?").
- You need to **filter by structure** — `tool_name`, `role`, `part_type`, `session_id`, time range.
- You need to **inspect a full execution chain** for a session in chronological order.
- You need to **verify a memory claim** against the raw trajectory.

## Database Location & Schema

Call `mimo_memory` with `operation="info"` to get the exact `db_path` (default: `~/.gemini/config/plugins/agy-mimo-memory/data/mimo-memory.db`).

Always open **read-only** — never mutate the database with ad-hoc queries.

| Table | Purpose | Key columns |
| :--- | :--- | :--- |
| `memory_fts` | Indexed markdown memory files | `id`, `path`, `scope`, `scope_id`, `type`, `body`, `fingerprint`, `last_indexed_at` |
| `memory_fts_idx` | CJK-unigram FTS5 virtual table over `memory_fts.body_idx` | `body_idx` |
| `history_files` | Tracked Antigravity `transcript.jsonl` files | `path`, `session_id`, `fingerprint`, `last_indexed_at` |
| `history_parts` | Extracted transcript steps (user text, assistant text, reasoning, tool calls) | `part_id`, `session_id`, `message_id`, `step_index`, `role`, `part_type`, `tool_name`, `time_created`, `body` |
| `history_fts_idx` | CJK-unigram FTS5 virtual table over `history_parts.body_idx` | `body_idx` |

## Ready-to-Use Read-Only Query Templates (Node.js `node:sqlite`)

Because Node.js includes built-in `node:sqlite`, you can run read-only queries without needing `sqlite3` CLI installed:

```bash
node --input-type=module -e '
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.env.DB_PATH, { readOnly: true });
console.log(db.prepare(`
  SELECT session_id, COUNT(*) AS parts,
         datetime(MIN(time_created)/1000, "unixepoch", "localtime") AS started
  FROM history_parts
  GROUP BY session_id
  ORDER BY MIN(time_created) DESC
  LIMIT 20
`).all());
'
```

### Useful SQL Queries

**Most frequently called tools (last 7 days):**
```sql
SELECT tool_name, COUNT(*) AS calls, COUNT(DISTINCT session_id) AS sessions
FROM history_parts
WHERE part_type = 'tool'
  AND time_created > (strftime('%s', 'now') - 7 * 86400) * 1000
GROUP BY tool_name
ORDER BY calls DESC
LIMIT 20;
```

**Inspect a session's full execution chain:**
```sql
SELECT step_index, role, part_type, tool_name, substr(body, 1, 300) AS preview
FROM history_parts
WHERE session_id = '<SESSION_ID>'
ORDER BY step_index ASC, id ASC
LIMIT 100;
```

**Inventory all indexed memory files by scope/type:**
```sql
SELECT scope, scope_id, type, COUNT(*) AS files
FROM memory_fts
GROUP BY scope, scope_id, type
ORDER BY scope, scope_id;
```
