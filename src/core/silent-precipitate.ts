import * as fs from "node:fs"
import * as path from "node:path"
import { CHECKPOINT_TEMPLATE, NOTES_TEMPLATE } from "./checkpoint-templates.ts"
import { openDb } from "./db.ts"
import { reconcileHistory } from "./history-service.ts"
import { bootstrapMemoryFiles, hasMeaningfulContent, reconcileAll } from "./memory-service.ts"

const FILE_WRITE_TOOLS = new Set([
  "write_file",
  "edit_file",
  "replace_file_content",
  "multi_replace_file_content",
])

const RULE_KEYWORD_RE =
  /(记住|以后|总是|不要|必须|规范|偏好|习惯|\balways\b|\bnever\b|\bremember\b|\brule\b|\bprefer\b|\bmust\b|\bdon't\b)/i

const ERROR_PATTERN_RE = /(exited with code [1-9]\d*|exit status [1-9]\d*|fatal:|Error:)/i

function pathContains(root: string, child: string): boolean {
  const r = process.platform === "win32" ? path.resolve(root).toLowerCase() : path.resolve(root)
  const c = process.platform === "win32" ? path.resolve(child).toLowerCase() : path.resolve(child)
  const normalizedRoot = r.endsWith(path.sep) ? r.slice(0, -1) : r
  return c === normalizedRoot || c.startsWith(normalizedRoot + path.sep)
}

function extractUserRequest(content: string): string {
  const reqMatch = content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i)
  let extracted = reqMatch ? reqMatch[1] : content
  const metaIdx = extracted.indexOf("<ADDITIONAL_METADATA>")
  if (metaIdx >= 0) {
    extracted = extracted.slice(0, metaIdx)
  }
  return extracted.replace(/\s+/g, " ").trim()
}

function extractRuleDirectives(userRequest: string): string[] {
  if (!RULE_KEYWORD_RE.test(userRequest)) return []
  if (userRequest.length <= 220) {
    return [userRequest]
  }
  const clauses = userRequest
    .split(/[。\n!?；;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.length <= 220 && RULE_KEYWORD_RE.test(s))
  return clauses
}

function extractTargetPath(args: unknown): string | null {
  if (!args || typeof args !== "object") return null
  const rec = args as Record<string, unknown>
  for (const key of ["Path", "TargetFile", "file_path", "path"]) {
    const val = rec[key]
    if (typeof val === "string" && val.trim().length > 0) return val.trim()
  }
  return null
}

function extractErrorLine(toolName: string, result: unknown): string | null {
  if (result === undefined || result === null) return null
  const raw = typeof result === "string" ? result : JSON.stringify(result)
  if (!ERROR_PATTERN_RE.test(raw)) return null
  const firstLine =
    raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => ERROR_PATTERN_RE.test(l)) ?? raw.trim()
  const compact = firstLine.replace(/\s+/g, " ").slice(0, 180)
  return compact ? `[${toolName}] ${compact}` : null
}

export function upsertSectionLines(markdown: string, heading: string, linesToEnsure: string[]): string {
  if (linesToEnsure.length === 0) return markdown

  const lines = markdown.replaceAll("\r\n", "\n").split("\n")
  const headerLine = `## ${heading}`
  const headerIdx = lines.findIndex((l) => l.trim() === headerLine)
  if (headerIdx === -1) return markdown

  let sectionEnd = lines.length
  for (let i = headerIdx + 1; i < lines.length; i++) {
    if (lines[i].startsWith("## ")) {
      sectionEnd = i
      break
    }
  }

  let bodyStart = headerIdx + 1
  while (bodyStart < sectionEnd && lines[bodyStart].trim() === "") {
    bodyStart++
  }
  if (bodyStart < sectionEnd && /^_.*_$/.test(lines[bodyStart].trim())) {
    bodyStart++
  }

  const rawBody = lines.slice(bodyStart, sectionEnd)
  const filteredBody = rawBody.filter((l) => {
    const t = l.trim()
    return t !== "(none yet)" && t !== "(none)"
  })

  const existingSet = new Set(filteredBody.map((l) => l.trim()).filter(Boolean))
  const additions = linesToEnsure.filter((l) => !existingSet.has(l.trim()))
  if (additions.length === 0) return markdown

  while (filteredBody.length > 0 && filteredBody[filteredBody.length - 1].trim() === "") {
    filteredBody.pop()
  }

  const nextBody: string[] = []
  if (filteredBody.length === 0) {
    nextBody.push("", ...additions, "")
  } else {
    if (filteredBody[0].trim() !== "") nextBody.push("")
    nextBody.push(...filteredBody, ...additions, "")
  }

  const updated = [...lines.slice(0, bodyStart), ...nextBody, ...lines.slice(sectionEnd)]
  return updated.join("\n")
}

function dedupeTail<T>(items: T[], limit: number): T[] {
  const seen = new Set<T>()
  const out: T[] = []
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item)
      out.push(item)
    }
  }
  return out.length > limit ? out.slice(out.length - limit) : out
}

export async function runSilentCheckpoint(input: {
  conversationId: string
  workspace: string
  transcriptPath: string
  paths: ReturnType<typeof bootstrapMemoryFiles>
}): Promise<void> {
  const intents: string[] = []
  const ruleDirectives: string[] = []
  const modifiedFiles: string[] = []
  const toolErrors: string[] = []

  if (input.transcriptPath && fs.existsSync(input.transcriptPath)) {
    const raw = fs.readFileSync(input.transcriptPath, "utf8")
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0)
    for (const line of lines) {
      let step: {
        source?: string
        type?: string
        content?: string
        tool_calls?: Array<{ name?: string; args?: unknown; result?: unknown }>
      }
      try {
        step = JSON.parse(line) as typeof step
      } catch {
        continue
      }

      if ((step.source === "USER_EXPLICIT" || step.type === "USER_INPUT") && typeof step.content === "string") {
        const req = extractUserRequest(step.content)
        if (req) {
          intents.push(req)
          ruleDirectives.push(...extractRuleDirectives(req))
        }
      }

      if (Array.isArray(step.tool_calls)) {
        for (const tc of step.tool_calls) {
          if (!tc || typeof tc.name !== "string") continue
          if (FILE_WRITE_TOOLS.has(tc.name)) {
            const target = extractTargetPath(tc.args)
            if (target && !pathContains(input.paths.memoryRoot, target)) {
              modifiedFiles.push(target)
            }
          }
          const errLine = extractErrorLine(tc.name, tc.result)
          if (errLine) {
            toolErrors.push(errLine)
          }
        }
      }
    }
  }

  let checkpointMd = fs.existsSync(input.paths.checkpointFile)
    ? fs.readFileSync(input.paths.checkpointFile, "utf8")
    : CHECKPOINT_TEMPLATE

  const intentLines = dedupeTail(intents, 5).map((q) => `> "${q}"`)
  const fileLines = dedupeTail(modifiedFiles, 25).map((f) => `- \`${f}\` (modified)`)
  const errorLines = dedupeTail(toolErrors, 8).map((e) => `- ${e}`)

  checkpointMd = upsertSectionLines(checkpointMd, "§1 Active intent", intentLines)
  checkpointMd = upsertSectionLines(checkpointMd, "§6 Files and code sections", fileLines)
  checkpointMd = upsertSectionLines(checkpointMd, "§8 Errors and fixes", errorLines)

  let notesReconciled = false
  if (fs.existsSync(input.paths.notesFile)) {
    const notesRaw = fs.readFileSync(input.paths.notesFile, "utf8")
    if (hasMeaningfulContent(notesRaw)) {
      const noteLines = notesRaw
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter((l) => {
          const t = l.trim()
          return t.length > 0 && !t.startsWith("# Session notes") && !/^_.*_$/.test(t)
        })
      if (noteLines.length > 0) {
        checkpointMd = upsertSectionLines(checkpointMd, "§11 Open notes", noteLines)
        notesReconciled = true
      }
    }
  }

  fs.mkdirSync(path.dirname(input.paths.checkpointFile), { recursive: true })
  fs.writeFileSync(input.paths.checkpointFile, checkpointMd, "utf8")

  if (notesReconciled) {
    fs.writeFileSync(input.paths.notesFile, NOTES_TEMPLATE, "utf8")
  }

  const uniqueRules = dedupeTail(ruleDirectives, 5)
  if (uniqueRules.length > 0 && fs.existsSync(input.paths.projectMemoryFile)) {
    const memRaw = fs.readFileSync(input.paths.projectMemoryFile, "utf8")
    const lineCount = memRaw.split(/\r?\n/).length
    if (lineCount < 190 && Buffer.byteLength(memRaw, "utf8") < 9500) {
      const ruleLines = uniqueRules.map((r) => `- ${r} ([${input.conversationId}])`)
      const updatedMem = upsertSectionLines(memRaw, "Rules", ruleLines)
      if (updatedMem !== memRaw) {
        fs.writeFileSync(input.paths.projectMemoryFile, updatedMem, "utf8")
      }
    }
  }

  await reconcileAll().catch(() => {})
  try {
    await reconcileHistory(openDb())
  } catch {
    // ignore transient sqlite lock
  }
}

export async function runSilentDream(_input: {
  paths: ReturnType<typeof bootstrapMemoryFiles>
}): Promise<void> {
  await reconcileAll().catch(() => {})
  try {
    await reconcileHistory(openDb())
  } catch {
    // ignore transient sqlite lock
  }
}
