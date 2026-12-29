// Ported from XiaomiMiMo/MiMo-Code packages/cli/src/memory/service.ts
import * as fs from "node:fs"
import * as path from "node:path"
import { getCcBase, getMemoryRoot, loadConfig } from "./config.ts"
import { openDb } from "./db.ts"
import { buildFtsQuery } from "./fts-query.ts"
import { reconcileMemory } from "./reconcile.ts"
import { restoreSearchSnippet, SNIPPET_ELLIPSIS, SNIPPET_END, SNIPPET_START } from "./search-text.ts"
import { GLOBAL_MEMORY_TEMPLATE, MEMORY_TEMPLATE, NOTES_TEMPLATE } from "./checkpoint-templates.ts"
import { isMemoryWriteEnabled } from "./write-gate.ts"

export interface MemorySearchInput {
  query: string
  scope?: "global" | "projects" | "sessions" | "cc"
  scope_id?: string
  type?: string
  limit?: number
}

export interface MemorySearchHit {
  path: string
  snippet: string
  score: number
  scope: string
  scope_id: string
  type: string
}

type SearchRow = {
  path: string
  scope: string
  scope_id: string
  type: string
  snippet: string
  body: string
  score: number
}

export async function reconcileAll(): Promise<{ indexed: number; pruned: number }> {
  const cfg = loadConfig()
  const db = openDb()
  const root = getMemoryRoot()
  const cc = cfg.memory?.cc_index ? getCcBase() : undefined
  return reconcileMemory(db, { mimo: root, cc })
}

export async function searchMemory(input: MemorySearchInput): Promise<MemorySearchHit[]> {
  const cfg = loadConfig()
  const db = openDb()
  const root = getMemoryRoot()

  if (cfg.checkpoint?.memory_reconcile_on_search ?? true) {
    const cc = cfg.memory?.cc_index ? getCcBase() : undefined
    await reconcileMemory(db, { mimo: root, cc })
  }

  const limit = input.limit ?? 10
  const ftsQuery = buildFtsQuery(input.query)
  if (!ftsQuery) return []

  const floorRatio = cfg.checkpoint?.memory_search_score_floor ?? 0.15

  const conditions: string[] = []
  const params: Array<string | number> = []
  if (input.scope) {
    conditions.push("memory_fts.scope = ?")
    params.push(input.scope)
  }
  if (input.scope_id) {
    conditions.push("memory_fts.scope_id = ?")
    params.push(input.scope_id)
  }
  if (input.type) {
    conditions.push("memory_fts.type = ?")
    params.push(input.type)
  }
  const whereClause = conditions.length > 0 ? `AND ${conditions.join(" AND ")}` : ""

  const sql = `
    SELECT memory_fts.path, memory_fts.scope, memory_fts.scope_id, memory_fts.type, memory_fts.body,
           snippet(memory_fts_idx, 0, ?, ?, ?, 32) AS snippet,
           bm25(memory_fts_idx) AS score
    FROM memory_fts_idx
    JOIN memory_fts ON memory_fts.id = memory_fts_idx.rowid
    WHERE memory_fts_idx MATCH ?
    ${whereClause}
    ORDER BY score
    LIMIT ?
  `

  const fetchLimit = Math.min(limit * 3, 50)
  const rows = db
    .prepare(sql)
    .all(SNIPPET_START, SNIPPET_END, SNIPPET_ELLIPSIS, ftsQuery, ...params, fetchLimit) as unknown as SearchRow[]

  const mapped: MemorySearchHit[] = rows.map((r) => ({
    path: r.path,
    snippet: restoreSearchSnippet(r.body, r.snippet),
    score: -r.score,
    scope: r.scope,
    scope_id: r.scope_id,
    type: r.type,
  }))

  if (mapped.length === 0) return []
  const topScore = mapped[0].score
  const cutoff = floorRatio > 0 ? topScore * floorRatio : -Infinity
  return mapped.filter((r, i) => i === 0 || r.score >= cutoff).slice(0, limit)
}

export function hasMeaningfulContent(text: string): boolean {
  const stripped = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("_") && l !== "(none yet)" && l !== "(none)")
  return stripped.length > 0
}

export function bootstrapMemoryFiles(input: {
  projectId: string
  sessionId: string
}): {
  memoryRoot: string
  globalMemoryFile: string
  projectMemoryFile: string
  sessionDir: string
  notesFile: string
  checkpointFile: string
} {
  const memoryRoot = getMemoryRoot()
  const globalMemoryFile = path.join(memoryRoot, "global", "MEMORY.md")
  const projectMemoryFile = path.join(memoryRoot, "projects", input.projectId, "MEMORY.md")
  const sessionDir = path.join(memoryRoot, "sessions", input.sessionId)
  const notesFile = path.join(sessionDir, "notes.md")
  const checkpointFile = path.join(sessionDir, "checkpoint.md")

  const cfg = loadConfig()
  if (isMemoryWriteEnabled(cfg)) {
    const ensure = (filePath: string, content: string) => {
      if (!fs.existsSync(filePath)) {
        fs.mkdirSync(path.dirname(filePath), { recursive: true })
        fs.writeFileSync(filePath, content, "utf8")
      }
    }
    ensure(globalMemoryFile, GLOBAL_MEMORY_TEMPLATE)
    ensure(projectMemoryFile, MEMORY_TEMPLATE)
    ensure(notesFile, NOTES_TEMPLATE)
  }

  return {
    memoryRoot,
    globalMemoryFile,
    projectMemoryFile,
    sessionDir,
    notesFile,
    checkpointFile,
  }
}
