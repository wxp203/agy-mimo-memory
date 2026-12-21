import * as readline from "node:readline"
import { getDataRoot, getDbPath, getMemoryRoot } from "./core/config.ts"
import { resolveProjectId } from "./core/paths.ts"
import { reconcileAll, searchMemory } from "./core/memory-service.ts"
import { aroundHistory, getHistoryPart, searchHistory } from "./core/history-service.ts"

interface JsonRpcRequest {
  jsonrpc: "2.0"
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

const MEMORY_TOOL_DESCRIPTION = [
  "Search session/project/global memory using BM25 over markdown bodies (CJK-aware FTS5).",
  "Use this to recall content persisted previously: project memory, session checkpoints, task narratives, notes, and global preferences.",
  "",
  "Memory layout: <memoryRoot>/<scope>/<scope_id>/<key>.md",
  "Scopes: global | projects | sessions | cc (opt-in Claude Code memory)",
  "",
  "QUERY GUIDELINES:",
  "- Queries are OR'd and BM25-ranked with a relative score floor (default 0.15).",
  "- Prefer 1-3 distinctive terms (function name, task ID, rare keyword) instead of long generic phrases.",
  "- Punctuation is stripped during tokenization; search individual tokens rather than full URLs.",
  "- A hit is authoritative. Use read_file on the returned path when you need the full body.",
  "- If you need an exact literal (DSN, port, command line) and memory only paraphrases it, escalate to mimo_history.",
  "",
  "Operations:",
  "- search (default): BM25 search with optional scope/scope_id/type/limit filters",
  "- reconcile: force-reconcile markdown files on disk with the SQLite FTS5 index",
  "- info: return memory root, DB path, and optional resolved project_id for a workspace_path",
].join("\n")

const HISTORY_TOOL_DESCRIPTION = [
  "Search RAW Antigravity conversation trajectory (transcript.jsonl): prior user/assistant messages, reasoning, and tool calls.",
  "Use mimo_memory first for curated knowledge; use mimo_history when you need verbatim wording, exact tool args/output, or details a summary glossed over.",
  "",
  "Three operations:",
  "- search: CJK-aware FTS5 BM25 over text, reasoning, and tool calls (returns bounded summaries with message_id and part_id)",
  "- around: given message_id, show bounded summaries of surrounding steps in that conversation",
  "- get: given part_id, read verbatim source text with UTF-16 paging (offset default 0, length 1-8000 default 4000)",
].join("\n")

const TOOLS = [
  {
    name: "mimo_memory",
    description: MEMORY_TOOL_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        operation: {
          type: "string",
          enum: ["search", "reconcile", "info"],
          default: "search",
          description: "Memory operation to perform",
        },
        query: {
          type: "string",
          description: "Search query (BM25 over markdown bodies; required for operation=search)",
        },
        scope: {
          type: "string",
          enum: ["global", "projects", "sessions", "cc"],
          description: "Filter by memory scope",
        },
        scope_id: {
          type: "string",
          description: "Filter by scope id (project hash, session id, or CC slug)",
        },
        type: {
          type: "string",
          description: "Filter by memory type (memory, checkpoint, progress, notes, free, feedback, project, reference, user)",
        },
        limit: {
          type: "number",
          description: "Max results (default 10)",
        },
        workspace_path: {
          type: "string",
          description: "Optional workspace path for operation=info to compute project_id",
        },
      },
    },
  },
  {
    name: "mimo_history",
    description: HISTORY_TOOL_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        operation: {
          type: "string",
          enum: ["search", "around", "get"],
          description: "History operation: search | around | get",
        },
        query: { type: "string", description: "Search query (for operation=search)" },
        session_id: { type: "string", description: "Filter by conversation/session ID" },
        tool_name: { type: "string", description: "Filter by tool name" },
        time_after: { type: "number", description: "Filter results after Unix ms timestamp" },
        time_before: { type: "number", description: "Filter results before Unix ms timestamp" },
        limit: { type: "number", description: "Max results (1-50, default 10)" },
        message_id: { type: "string", description: "Anchor message_id (for operation=around)" },
        before: { type: "number", description: "Steps before anchor (0-50, default 3)" },
        after: { type: "number", description: "Steps after anchor (0-50, default 3)" },
        part_id: { type: "string", description: "Target part_id (for operation=get)" },
        offset: { type: "number", description: "UTF-16 cursor (default 0)" },
        length: { type: "number", description: "Page length 1-8000 (default 4000)" },
      },
      required: ["operation"],
    },
  },
]

const BUDGET = 19500
const OMIT = "[More summaries omitted; narrow search/around or call get on the part_id you need.]"

function bounded(lines: string[]): string {
  const result: string[] = []
  let bytes = 0
  let truncated = false
  for (const line of lines) {
    const lineBytes = Buffer.byteLength(line) + 1
    if (bytes + lineBytes > BUDGET) {
      truncated = true
      break
    }
    result.push(line)
    bytes += lineBytes
  }
  if (truncated) result.push(OMIT)
  return result.join("\n")
}

async function handleMemoryTool(args: Record<string, unknown>): Promise<string> {
  const op = typeof args.operation === "string" ? args.operation : "search"

  if (op === "info") {
    const workspace = typeof args.workspace_path === "string" ? args.workspace_path : undefined
    const info: Record<string, unknown> = {
      data_root: getDataRoot(),
      memory_root: getMemoryRoot(),
      db_path: getDbPath(),
    }
    if (workspace) {
      info.project_id = resolveProjectId(workspace)
    }
    return JSON.stringify(info, null, 2)
  }

  if (op === "reconcile") {
    const stats = await reconcileAll()
    return `Memory index reconciled: indexed=${stats.indexed}, pruned=${stats.pruned}.`
  }

  const query = typeof args.query === "string" ? args.query : ""
  if (!query.trim()) {
    return "operation=search requires a non-empty query."
  }

  const results = await searchMemory({
    query,
    scope: args.scope as "global" | "projects" | "sessions" | "cc" | undefined,
    scope_id: typeof args.scope_id === "string" ? args.scope_id : undefined,
    type: typeof args.type === "string" ? args.type : undefined,
    limit: typeof args.limit === "number" ? args.limit : undefined,
  })

  if (results.length === 0) {
    return [
      `No matches for "${query}".`,
      "",
      "0 results does NOT mean it was never recorded. Escalate before giving up:",
      "1. Retry with FEWER / more distinctive terms — queries are OR-joined and",
      "   ranked, so 1-2 rare words (an exact ID, function name, flag) beat a long",
      '   descriptive phrase. Drop generic words ("config", "params", "database").',
      "2. For a LITERAL string the tokenizer splits (URLs like postgres://..., ports",
      "   like 5433, paths) — grep the memory dir directly; FTS can't see it.",
      "3. For VERBATIM recall of something a summary may have glossed over (exact",
      "   command, the user's precise wording) — use mimo_history: search/around",
      "   give summaries, then get(part_id) reads the original text.",
      "Widen scope progressively: session -> project -> global -> history.",
    ].join("\n")
  }

  const lines = [
    `Found ${results.length} match${results.length === 1 ? "" : "es"} (BM25-ranked, best first).`,
    "A hit here is authoritative — use it even if a parallel/sibling query returned nothing.",
    "If you need the FULL body (snippets are truncated), read_file the path.",
    "If you need an EXACT literal (a connection string, port, token, full command line, path) and the snippet/body only paraphrases it, search mimo_history then get(part_id) for the original text.",
    "",
  ]
  for (const r of results) {
    lines.push(`### ${r.path}`)
    lines.push(`Scope: ${r.scope}${r.scope_id ? `/${r.scope_id}` : ""}, Type: ${r.type}, Score: ${r.score.toFixed(3)}`)
    lines.push(r.snippet)
    lines.push("")
  }
  return lines.join("\n")
}

async function handleHistoryTool(args: Record<string, unknown>): Promise<string> {
  const op = typeof args.operation === "string" ? args.operation : ""

  if (op === "get") {
    const partId = typeof args.part_id === "string" ? args.part_id : ""
    if (!partId) return "operation=get requires part_id."
    const res = await getHistoryPart({
      part_id: partId,
      offset: typeof args.offset === "number" ? args.offset : undefined,
      length: typeof args.length === "number" ? args.length : undefined,
    })
    if (!res) return "Part not found."
    return [
      `offset=${res.offset} next_offset=${res.next_offset} total_length=${res.total_length} has_more=${res.has_more}`,
      res.has_more
        ? `Continue: mimo_history operation=get with part_id="${partId}", offset=${res.next_offset}.`
        : "End of detail.",
      res.text,
    ].join("\n")
  }

  if (op === "search") {
    const query = typeof args.query === "string" ? args.query : ""
    if (!query.trim()) return "operation=search requires query."
    const hits = await searchHistory({
      query,
      session_id: typeof args.session_id === "string" ? args.session_id : undefined,
      tool_name: typeof args.tool_name === "string" ? args.tool_name : undefined,
      time_after: typeof args.time_after === "number" ? args.time_after : undefined,
      time_before: typeof args.time_before === "number" ? args.time_before : undefined,
      limit: typeof args.limit === "number" ? args.limit : undefined,
    })
    if (hits.length === 0) return "0 matches. Broaden the query or use mimo_memory search."
    return bounded([
      `Found ${hits.length} matches. Summaries only; use mimo_history operation=get part_id=... for full details.`,
      ...hits.map(
        (h) =>
          `### session_id=${h.session_id} message_id=${h.message_id} part_id=${h.part_id} time=${h.time_created}\n${h.tool_name ?? ""} score=${h.score.toFixed(3)}\n${h.snippet}`,
      ),
    ])
  }

  if (op === "around") {
    const messageId = typeof args.message_id === "string" ? args.message_id : ""
    if (!messageId) return "operation=around requires message_id."
    const res = await aroundHistory({
      message_id: messageId,
      before: typeof args.before === "number" ? args.before : undefined,
      after: typeof args.after === "number" ? args.after : undefined,
    })
    if (res.messages.length === 0) return "Anchor message not found."
    const lines = [`Session ${res.session_id}. Summaries only; use mimo_history operation=get part_id=... for full details.`]
    for (const m of res.messages) {
      lines.push(`${m.matched ? ">>>" : "---"} message_id=${m.message_id} time=${m.time_created}`)
      for (const p of m.parts) {
        lines.push(`part_id=${p.part_id} ${p.role} ${p.type}\n${p.text}`)
      }
    }
    return bounded(lines)
  }

  return `Unknown operation "${op}". Expected search | around | get.`
}

function send(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`)
}

async function handleRequest(req: JsonRpcRequest): Promise<void> {
  const { id, method, params } = req
  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return
  }

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "agy-mimo-memory", version: "1.0.0" },
      },
    })
    return
  }

  if (method === "ping") {
    send({ jsonrpc: "2.0", id, result: {} })
    return
  }

  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } })
    return
  }

  if (method === "tools/call") {
    const toolName = typeof params?.name === "string" ? params.name : ""
    const toolArgs = (params?.arguments && typeof params.arguments === "object"
      ? params.arguments
      : {}) as Record<string, unknown>

    try {
      let text: string
      if (toolName === "mimo_memory") {
        text = await handleMemoryTool(toolArgs)
      } else if (toolName === "mimo_history") {
        text = await handleHistoryTool(toolArgs)
      } else {
        send({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        })
        return
      }
      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text }],
        },
      })
    } catch (err) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: `Error executing ${toolName}: ${String(err)}` }],
        },
      })
    }
    return
  }

  if (id !== undefined) {
    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    })
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on("line", (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  try {
    const req = JSON.parse(trimmed) as JsonRpcRequest
    void handleRequest(req)
  } catch (err) {
    process.stderr.write(`mimo-memory parse error: ${String(err)}\n`)
  }
})
