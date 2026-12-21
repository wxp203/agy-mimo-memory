import * as fs from "node:fs"
import { resolveProjectId } from "../core/paths.ts"
import { bootstrapMemoryFiles, reconcileAll } from "../core/memory-service.ts"

interface SessionStartInput {
  conversationId?: string
  workspacePaths?: string[]
  cwd?: string
}

const MAX_INJECT_CHARS = 8000

function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let data = ""
    process.stdin.setEncoding("utf8")
    process.stdin.on("data", (chunk) => {
      data += chunk
    })
    process.stdin.on("end", () => resolve(data))
  })
}

function hasMeaningfulContent(text: string): boolean {
  const stripped = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("_") && l !== "(none yet)" && l !== "(none)")
  return stripped.length > 0
}

function readTruncated(filePath: string): string | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8")
    if (!hasMeaningfulContent(raw)) return null
    if (raw.length <= MAX_INJECT_CHARS) return raw.trim()
    return `${raw.slice(0, MAX_INJECT_CHARS).trim()}\n\n[Truncated at ${MAX_INJECT_CHARS} chars; use read_file on ${filePath} for full content.]`
  } catch {
    return null
  }
}

async function main(): Promise<void> {
  const raw = await readStdin()
  let input: SessionStartInput = {}
  try {
    if (raw.trim()) input = JSON.parse(raw) as SessionStartInput
  } catch {
    // fail open with defaults
  }

  const workspace = input.workspacePaths?.[0] || input.cwd || process.cwd()
  const projectId = resolveProjectId(workspace)
  const sessionId = input.conversationId || "default"

  const paths = bootstrapMemoryFiles({ projectId, sessionId })

  // Best-effort quick reconcile so FTS5 index is ready at session start
  await reconcileAll().catch(() => {})

  const reminderLines = [
    "<system-reminder>",
    "Memory paths for this conversation — the real values of `<memoryRoot>`, `<project_id>`, and `<session_id>` in the Memory system instructions:",
    `- Memory root: ${paths.memoryRoot}`,
    `- Global memory: ${paths.globalMemoryFile}`,
    `- Project memory: ${paths.projectMemoryFile}`,
    `- Current session memory directory: ${paths.sessionDir}/`,
    `- Session notes scratchpad: ${paths.notesFile}`,
    `- Session checkpoint: ${paths.checkpointFile}`,
    "</system-reminder>",
  ]

  const globalBody = readTruncated(paths.globalMemoryFile)
  if (globalBody) {
    reminderLines.push("", "# Loaded Global Memory", globalBody)
  }

  const projectBody = readTruncated(paths.projectMemoryFile)
  if (projectBody) {
    reminderLines.push("", "# Loaded Project Memory", projectBody)
  }

  const output = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: reminderLines.join("\n"),
        },
      },
    ],
  }

  process.stdout.write(`${JSON.stringify(output)}\n`)
}

void main().catch(() => {
  process.stdout.write("{}\n")
})
