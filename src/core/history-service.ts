// Indexes Antigravity's native transcript.jsonl trajectories into SQLite FTS5
// and implements MiMo-Code's history tool operations: search, around, get.
import * as fs from "node:fs/promises"
import type { Dirent } from "node:fs"
import * as path from "node:path"
import type { DatabaseSync } from "node:sqlite"
import { getAntigravityBrainRoot } from "./config.ts"
import { openDb } from "./db.ts"
import { buildHistoryFtsQuery } from "./history-fts-query.ts"
import { buildSearchIndexText, restoreSearchSnippet, SNIPPET_ELLIPSIS, SNIPPET_END, SNIPPET_START } from "./search-text.ts"

interface TranscriptStep {
  step_index?: number
  source?: string
  type?: string
  status?: string
  created_at?: string
  content?: string
  thinking?: string
  tool_calls?: Array<{
    id?: string
    name?: string
    args?: unknown
    result?: unknown
  }>
}

async function findTranscriptFiles(brainRoot: string): Promise<Array<{ sessionId: string; filePath: string }>> {
  const entries = await fs.readdir(brainRoot, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return [] as Dirent[]
    throw e
  })
  const out: Array<{ sessionId: string; filePath: string }> = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const sessionId = entry.name
    const compactPath = path.join(brainRoot, sessionId, ".system_generated", "logs", "transcript.jsonl")
    const exists = await fs
      .stat(compactPath)
      .then((s) => s.isFile())
      .catch(() => false)
    if (exists) {
      out.push({ sessionId, filePath: compactPath })
    }
  }
  return out
}

function parseTimestamp(iso?: string): number {
  if (!iso) return 0
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : 0
}

function extractParts(sessionId: string, line: string, lineIdx: number): Array<{
  part_id: string
  session_id: string
  message_id: string
  step_index: number
  role: string
  part_type: string
  tool_name: string | null
  time_created: number
  body: string
}> {
  let step: TranscriptStep
  try {
    step = JSON.parse(line) as TranscriptStep
  } catch {
    return []
  }

  const stepIndex = typeof step.step_index === "number" ? step.step_index : lineIdx
  const messageId = `${sessionId}:step:${stepIndex}`
  const role = step.source === "USER_EXPLICIT" || step.type === "USER_INPUT" ? "user" : "assistant"
  const timeCreated = parseTimestamp(step.created_at)
  const parts: Array<{
    part_id: string
    session_id: string
    message_id: string
    step_index: number
    role: string
    part_type: string
    tool_name: string | null
    time_created: number
    body: string
  }> = []

  if (typeof step.content === "string" && step.content.trim().length > 0) {
    parts.push({
      part_id: `${messageId}:text`,
      session_id: sessionId,
      message_id: messageId,
      step_index: stepIndex,
      role,
      part_type: step.type === "USER_INPUT" ? "user_text" : "text",
      tool_name: null,
      time_created: timeCreated,
      body: step.content,
    })
  }

  if (typeof step.thinking === "string" && step.thinking.trim().length > 0) {
    parts.push({
      part_id: `${messageId}:thinking`,
      session_id: sessionId,
      message_id: messageId,
      step_index: stepIndex,
      role: "assistant",
      part_type: "reasoning",
      tool_name: null,
      time_created: timeCreated,
      body: step.thinking,
    })
  }

  if (Array.isArray(step.tool_calls)) {
    for (let i = 0; i < step.tool_calls.length; i++) {
      const tc = step.tool_calls[i]
      if (!tc) continue
      const toolName = typeof tc.name === "string" ? tc.name : "unknown"
      const serialized = JSON.stringify({ tool: toolName, args: tc.args, result: tc.result })
      parts.push({
        part_id: `${messageId}:tool:${i}`,
        session_id: sessionId,
        message_id: messageId,
        step_index: stepIndex,
        role: "assistant",
        part_type: "tool",
        tool_name: toolName,
        time_created: timeCreated,
        body: serialized,
      })
    }
  }

  return parts
}

export async function reconcileHistory(db: DatabaseSync): Promise<{ indexedFiles: number; indexedParts: number }> {
  const brainRoot = getAntigravityBrainRoot()
  const files = await findTranscriptFiles(brainRoot)

  const existing = new Map<string, string>(
    (db.prepare("SELECT path, fingerprint FROM history_files").all() as Array<{ path: string; fingerprint: string }>).map(
      (r) => [r.path, r.fingerprint],
    ),
  )

  let indexedFiles = 0
  let indexedParts = 0

  const delSessionParts = db.prepare("DELETE FROM history_parts WHERE session_id = ?")
  const upsertFile = db.prepare(`
    INSERT INTO history_files (path, session_id, fingerprint, last_indexed_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET
      fingerprint = excluded.fingerprint,
      last_indexed_at = excluded.last_indexed_at
  `)
  const insertPart = db.prepare(`
    INSERT OR REPLACE INTO history_parts
      (part_id, session_id, message_id, step_index, role, part_type, tool_name, time_created, body, body_idx)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  for (const { sessionId, filePath } of files) {
    const stat = await fs.stat(filePath).catch(() => null)
    if (!stat) continue
    const fingerprint = `${stat.size}-${stat.mtimeMs}`
    if (existing.get(filePath) === fingerprint) continue

    const raw = await fs.readFile(filePath, "utf8").catch(() => "")
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0)

    db.exec("BEGIN IMMEDIATE")
    try {
      delSessionParts.run(sessionId)
      for (let i = 0; i < lines.length; i++) {
        const parts = extractParts(sessionId, lines[i], i)
        for (const p of parts) {
          insertPart.run(
            p.part_id,
            p.session_id,
            p.message_id,
            p.step_index,
            p.role,
            p.part_type,
            p.tool_name,
            p.time_created,
            p.body,
            buildSearchIndexText(p.body),
          )
          indexedParts++
        }
      }
      upsertFile.run(filePath, sessionId, fingerprint, Date.now())
      db.exec("COMMIT")
      indexedFiles++
    } catch (err) {
      db.exec("ROLLBACK")
      throw err
    }
  }

  return { indexedFiles, indexedParts }
}

export interface HistorySearchInput {
  query: string
  session_id?: string
  tool_name?: string
  time_after?: number
  time_before?: number
  limit?: number
}

export interface HistorySearchHit {
  session_id: string
  message_id: string
  part_id: string
  tool_name: string | null
  time_created: number
  score: number
  snippet: string
}

export async function searchHistory(input: HistorySearchInput): Promise<HistorySearchHit[]> {
  const db = openDb()
  await reconcileHistory(db)

  const { fts } = buildHistoryFtsQuery(input.query)
  if (!fts) return []

  const conditions: string[] = []
  const params: Array<string | number> = []
  if (input.session_id) {
    conditions.push("history_parts.session_id = ?")
    params.push(input.session_id)
  }
  if (input.tool_name) {
    conditions.push("history_parts.tool_name = ?")
    params.push(input.tool_name)
  }
  if (typeof input.time_after === "number") {
    conditions.push("history_parts.time_created >= ?")
    params.push(input.time_after)
  }
  if (typeof input.time_before === "number") {
    conditions.push("history_parts.time_created <= ?")
    params.push(input.time_before)
  }
  const whereClause = conditions.length > 0 ? `AND ${conditions.join(" AND ")}` : ""
  const limit = Math.min(Math.max(input.limit ?? 10, 1), 50)

  const sql = `
    SELECT history_parts.session_id, history_parts.message_id, history_parts.part_id,
           history_parts.tool_name, history_parts.time_created, history_parts.body,
           snippet(history_fts_idx, 0, ?, ?, ?, 28) AS snippet,
           bm25(history_fts_idx) AS score
    FROM history_fts_idx
    JOIN history_parts ON history_parts.id = history_fts_idx.rowid
    WHERE history_fts_idx MATCH ?
    ${whereClause}
    ORDER BY score
    LIMIT ?
  `

  const rows = db
    .prepare(sql)
    .all(SNIPPET_START, SNIPPET_END, SNIPPET_ELLIPSIS, fts, ...params, limit) as unknown as Array<{
    session_id: string
    message_id: string
    part_id: string
    tool_name: string | null
    time_created: number
    body: string
    snippet: string
    score: number
  }>

  return rows.map((r) => ({
    session_id: r.session_id,
    message_id: r.message_id,
    part_id: r.part_id,
    tool_name: r.tool_name,
    time_created: r.time_created,
    score: -r.score,
    snippet: restoreSearchSnippet(r.body, r.snippet),
  }))
}

export async function aroundHistory(input: {
  message_id: string
  before?: number
  after?: number
}): Promise<{
  session_id: string
  messages: Array<{
    matched: boolean
    message_id: string
    time_created: number
    parts: Array<{ part_id: string; role: string; type: string; text: string }>
  }>
}> {
  const db = openDb()
  await reconcileHistory(db)

  const anchor = db
    .prepare("SELECT session_id, step_index FROM history_parts WHERE message_id = ? LIMIT 1")
    .get(input.message_id) as { session_id: string; step_index: number } | undefined

  if (!anchor) return { session_id: "", messages: [] }

  const before = Math.min(Math.max(input.before ?? 3, 0), 50)
  const after = Math.min(Math.max(input.after ?? 3, 0), 50)

  const rows = db
    .prepare(
      `
      SELECT message_id, step_index, part_id, role, part_type, time_created, body
      FROM history_parts
      WHERE session_id = ?
        AND step_index BETWEEN ? AND ?
      ORDER BY step_index ASC, id ASC
      `,
    )
    .all(anchor.session_id, anchor.step_index - before, anchor.step_index + after) as unknown as Array<{
    message_id: string
    step_index: number
    part_id: string
    role: string
    part_type: string
    time_created: number
    body: string
  }>

  const byMsg = new Map<
    string,
    {
      matched: boolean
      message_id: string
      time_created: number
      parts: Array<{ part_id: string; role: string; type: string; text: string }>
    }
  >()

  for (const r of rows) {
    let entry = byMsg.get(r.message_id)
    if (!entry) {
      entry = {
        matched: r.message_id === input.message_id,
        message_id: r.message_id,
        time_created: r.time_created,
        parts: [],
      }
      byMsg.set(r.message_id, entry)
    }
    const preview = r.body.length > 400 ? `${r.body.slice(0, 400)}... [truncated; use history get]` : r.body
    entry.parts.push({
      part_id: r.part_id,
      role: r.role,
      type: r.part_type,
      text: preview,
    })
  }

  return { session_id: anchor.session_id, messages: Array.from(byMsg.values()) }
}

/** UTF-16 safe slicing that never splits a surrogate pair (ported from MiMo-Code history/media.ts). */
function safeSlice(text: string, offset: number, length: number): {
  text: string
  offset: number
  next_offset: number
  total_length: number
  has_more: boolean
} {
  const total = text.length
  let start = Math.min(Math.max(offset, 0), total)
  if (start > 0 && start < total) {
    const code = text.charCodeAt(start)
    if (code >= 0xdc00 && code <= 0xdfff) start--
  }
  let end = Math.min(start + length, total)
  if (end > start && end < total) {
    const prev = text.charCodeAt(end - 1)
    if (prev >= 0xd800 && prev <= 0xdbff) end++
  }
  return {
    text: text.slice(start, end),
    offset: start,
    next_offset: end,
    total_length: total,
    has_more: end < total,
  }
}

export async function getHistoryPart(input: {
  part_id: string
  offset?: number
  length?: number
}): Promise<{
  text: string
  offset: number
  next_offset: number
  total_length: number
  has_more: boolean
} | null> {
  const db = openDb()
  let row = db.prepare("SELECT body FROM history_parts WHERE part_id = ?").get(input.part_id) as
    | { body: string }
    | undefined
  if (!row) {
    await reconcileHistory(db)
    row = db.prepare("SELECT body FROM history_parts WHERE part_id = ?").get(input.part_id) as
      | { body: string }
      | undefined
  }
  if (!row) return null
  const length = Math.min(Math.max(input.length ?? 4000, 1), 8000)
  return safeSlice(row.body, input.offset ?? 0, length)
}
