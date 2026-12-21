// Ported from XiaomiMiMo/MiMo-Code packages/cli/src/memory/reconcile.ts
import * as fs from "node:fs/promises"
import type { Dirent } from "node:fs"
import * as path from "node:path"
import type { DatabaseSync } from "node:sqlite"
import { parsePath, parseCcPath, parseCcFrontmatterType, type MemoryLocator } from "./paths.ts"
import { buildSearchIndexText } from "./search-text.ts"

export async function walkMemoryDir(root: string): Promise<string[]> {
  const out: string[] = []
  async function recurse(dir: string) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return [] as Dirent[]
      throw e
    })
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) await recurse(full)
      else if (entry.isFile() && full.endsWith(".md")) out.push(full)
    }
  }
  await recurse(root)
  return out
}

export async function walkCcRoot(base: string): Promise<string[]> {
  const slugs = await fs.readdir(base, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return [] as Dirent[]
    throw e
  })
  const out: string[] = []
  for (const entry of slugs) {
    if (!entry.isDirectory()) continue
    const memoryDir = path.join(base, entry.name, "memory")
    const exists = await fs
      .stat(memoryDir)
      .then(() => true)
      .catch(() => false)
    if (!exists) continue
    const files = await walkMemoryDir(memoryDir)
    for (const f of files) out.push(f)
  }
  return out
}

export async function indexFromDisk(
  db: DatabaseSync,
  absPath: string,
  loc: MemoryLocator,
  bodyType: "mimo" | "cc",
  oldFingerprint?: string,
): Promise<"hit" | "updated" | "skipped"> {
  const stat = await fs.stat(absPath).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null
    throw e
  })
  if (!stat) return "skipped"
  const fingerprint = `${stat.size}-${stat.mtimeMs}`
  if (oldFingerprint === fingerprint) return "hit"

  const body = await fs.readFile(absPath, "utf8")
  const body_idx = buildSearchIndexText(body)
  const finalType = bodyType === "cc" ? (parseCcFrontmatterType(body) ?? "free") : loc.type

  db.prepare(
    `
    INSERT INTO memory_fts (path, scope, scope_id, type, body, body_idx, fingerprint, last_indexed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET
      scope = excluded.scope,
      scope_id = excluded.scope_id,
      type = excluded.type,
      body = excluded.body,
      body_idx = excluded.body_idx,
      fingerprint = excluded.fingerprint,
      last_indexed_at = excluded.last_indexed_at
    `,
  ).run(absPath, loc.scope, loc.scope_id, finalType, body, body_idx, fingerprint, Date.now())

  return "updated"
}

export async function reconcileMemory(
  db: DatabaseSync,
  roots: { mimo: string; cc?: string },
): Promise<{ indexed: number; pruned: number }> {
  const mimoFiles = new Set(await walkMemoryDir(roots.mimo))
  const ccFiles = roots.cc ? new Set(await walkCcRoot(roots.cc)) : new Set<string>()
  const diskPaths = new Set<string>([...mimoFiles, ...ccFiles])

  const existingRows = db.prepare("SELECT path, fingerprint FROM memory_fts").all() as Array<{
    path: string
    fingerprint: string
  }>
  const indexed = new Map<string, string>(existingRows.map((r) => [r.path, r.fingerprint]))

  let pruned = 0
  const deleteStmt = db.prepare("DELETE FROM memory_fts WHERE path = ?")
  for (const p of indexed.keys()) {
    if (!diskPaths.has(p)) {
      deleteStmt.run(p)
      pruned++
    }
  }

  let indexedCount = 0
  for (const p of mimoFiles) {
    const loc = parsePath(p)
    if (!loc) continue
    const result = await indexFromDisk(db, p, loc, "mimo", indexed.get(p))
    if (result === "updated") indexedCount++
  }
  for (const p of ccFiles) {
    const loc = parseCcPath(p)
    if (!loc) continue
    const result = await indexFromDisk(db, p, loc, "cc", indexed.get(p))
    if (result === "updated") indexedCount++
  }

  return { indexed: indexedCount, pruned }
}
