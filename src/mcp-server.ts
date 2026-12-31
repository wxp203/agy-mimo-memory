import * as fs from "node:fs"
import * as path from "node:path"
import * as readline from "node:readline"
import { fileURLToPath } from "node:url"
import {
  DEFAULT_CONFIG,
  getConfigPath,
  getDataRoot,
  getDbPath,
  getMemoryRoot,
  getResolvedConfig,
  validateAndSaveConfig,
} from "./core/config.ts"
import { loadAutoState } from "./core/auto-precipitate.ts"
import { resolveProjectId } from "./core/paths.ts"
import { reconcileAll, searchMemory } from "./core/memory-service.ts"
import { aroundHistory, getHistoryPart, searchHistory } from "./core/history-service.ts"

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const SETTINGS_APP_URI = "ui://agy-mimo-memory/settings.html"
const SETTINGS_APP_MIME = "text/html;profile=mcp-app"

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
  {
    name: "mimo_settings",
    title: "MiMo Memory 设置",
    description: "Open the interactive AGY MiMo Memory configuration and status panel.",
    inputSchema: {
      type: "object",
      properties: {},
    },
    _meta: {
      ui: {
        resourceUri: SETTINGS_APP_URI,
      },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "MiMo Memory 设置", hideFloatingComposer: true },
          { type: "global", title: "MiMo Memory" },
        ],
      },
    },
  },
  {
    name: "mimo_settings_get",
    title: "Get MiMo Memory settings",
    description: "Return current AGY MiMo Memory configuration and runtime status for the UI.",
    inputSchema: {
      type: "object",
      properties: {},
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "mimo_settings_save",
    title: "Save MiMo Memory settings",
    description: "Validate and persist AGY MiMo Memory configuration to config.json.",
    inputSchema: {
      type: "object",
      properties: {
        config: {
          type: "object",
          description: "Updated AGY MiMo Memory configuration object",
        },
      },
      required: ["config"],
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "mimo_settings_reconcile",
    title: "Reconcile MiMo Memory index",
    description: "Rebuild/reconcile FTS5 memory index from markdown files and return updated status.",
    inputSchema: {
      type: "object",
      properties: {},
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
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

function readSettingsAppHtml(): string {
  const htmlPath = process.env.MIMO_SETTINGS_APP_HTML?.trim() || path.join(PLUGIN_ROOT, "assets", "settings-app.html")
  return fs.readFileSync(htmlPath, "utf8")
}

function countMarkdownFiles(dir: string): number {
  let count = 0
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      count += countMarkdownFiles(full)
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      count++
    }
  }
  return count
}

function buildSettingsSnapshot(extra?: Record<string, unknown>): Record<string, unknown> {
  const dbPath = getDbPath()
  let dbSizeBytes = 0
  try {
    dbSizeBytes = fs.statSync(dbPath).size
  } catch {
    dbSizeBytes = 0
  }

  const autoState = loadAutoState()
  const memoryRoot = getMemoryRoot()

  return {
    config: getResolvedConfig(),
    defaults: DEFAULT_CONFIG,
    configPath: getConfigPath(),
    dataRoot: getDataRoot(),
    memoryRoot,
    dbPath,
    status: {
      dbSizeBytes,
      lastDreamAt: autoState.lastDreamAt ?? 0,
      sessionCount: Object.keys(autoState.sessions ?? {}).length,
      memoryFilesCount: countMarkdownFiles(memoryRoot),
    },
    ...(extra ?? {}),
  }
}

interface ToolResponsePayload {
  text: string
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

function handleSettingsOpenTool(): ToolResponsePayload {
  const snapshot = buildSettingsSnapshot()
  const cfg = snapshot.config as typeof DEFAULT_CONFIG
  const st = snapshot.status as { sessionCount: number; memoryFilesCount: number; dbSizeBytes: number }
  return {
    text: [
      `AGY MiMo Memory settings panel ready.`,
      `- auto_checkpoint: enabled=${cfg.auto_checkpoint.enabled}, mode=${cfg.auto_checkpoint.mode}`,
      `- auto_dream: enabled=${cfg.auto_dream.enabled}, mode=${cfg.auto_dream.mode}`,
      `- disable_write=${cfg.memory.disable_write}, sessions=${st.sessionCount}, files=${st.memoryFilesCount}`,
    ].join("\n"),
    structuredContent: snapshot,
  }
}

function handleSettingsGetTool(): ToolResponsePayload {
  const snapshot = buildSettingsSnapshot({ ok: true })
  return {
    text: JSON.stringify(snapshot),
    structuredContent: snapshot,
  }
}

function handleSettingsSaveTool(args: Record<string, unknown>): ToolResponsePayload {
  const saved = validateAndSaveConfig(args.config)
  if (!saved.ok) {
    return {
      text: `Failed to save settings: ${saved.error}`,
      structuredContent: { ok: false, error: saved.error },
      isError: true,
    }
  }
  const snapshot = buildSettingsSnapshot({ ok: true })
  return {
    text: `Saved settings to ${saved.configPath}.`,
    structuredContent: snapshot,
  }
}

async function handleSettingsReconcileTool(): Promise<ToolResponsePayload> {
  const stats = await reconcileAll()
  const snapshot = buildSettingsSnapshot({
    ok: true,
    reconcileResult: stats,
  })
  return {
    text: `Memory index reconciled: indexed=${stats.indexed}, pruned=${stats.pruned}.`,
    structuredContent: snapshot,
  }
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
        capabilities: { tools: {}, resources: {} },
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

  if (method === "resources/list") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        resources: [
          {
            uri: SETTINGS_APP_URI,
            name: "AGY MiMo Memory Settings",
            description: "Interactive configuration and status panel for AGY MiMo Memory",
            mimeType: SETTINGS_APP_MIME,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      },
    })
    return
  }

  if (method === "resources/read") {
    const uri = typeof params?.uri === "string" ? params.uri : ""
    if (uri !== SETTINGS_APP_URI) {
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: `Unknown resource URI: ${uri}` },
      })
      return
    }
    try {
      const html = readSettingsAppHtml()
      send({
        jsonrpc: "2.0",
        id,
        result: {
          contents: [
            {
              uri: SETTINGS_APP_URI,
              mimeType: SETTINGS_APP_MIME,
              text: html,
              _meta: {
                ui: {
                  prefersBorder: false,
                },
              },
            },
          ],
        },
      })
    } catch (err) {
      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: `Failed to read resource ${uri}: ${String(err)}` },
      })
    }
    return
  }

  if (method === "tools/call") {
    const toolName = typeof params?.name === "string" ? params.name : ""
    const toolArgs = (params?.arguments && typeof params.arguments === "object"
      ? params.arguments
      : {}) as Record<string, unknown>

    try {
      let payload: ToolResponsePayload
      if (toolName === "mimo_memory") {
        payload = { text: await handleMemoryTool(toolArgs) }
      } else if (toolName === "mimo_history") {
        payload = { text: await handleHistoryTool(toolArgs) }
      } else if (toolName === "mimo_settings") {
        payload = handleSettingsOpenTool()
      } else if (toolName === "mimo_settings_get") {
        payload = handleSettingsGetTool()
      } else if (toolName === "mimo_settings_save") {
        payload = handleSettingsSaveTool(toolArgs)
      } else if (toolName === "mimo_settings_reconcile") {
        payload = await handleSettingsReconcileTool()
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
          ...(payload.isError ? { isError: true } : {}),
          content: [{ type: "text", text: payload.text }],
          ...(payload.structuredContent !== undefined ? { structuredContent: payload.structuredContent } : {}),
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
