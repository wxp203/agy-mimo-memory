import { getMemoryRoot, loadConfig } from "../core/config.ts"
import { resolveProjectId } from "../core/paths.ts"
import { assertMemoryWriteAllowed } from "../core/memory-path-guard.ts"
import { isMemoryWriteEnabled } from "../core/write-gate.ts"

interface PreToolUseInput {
  conversationId?: string
  workspacePaths?: string[]
  cwd?: string
  toolCall?: {
    id?: string
    name?: string
    args?: Record<string, unknown>
  }
}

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

function extractTargetPath(args?: Record<string, unknown>): string | null {
  if (!args) return null
  for (const key of ["Path", "TargetFile", "file_path", "path"]) {
    const val = args[key]
    if (typeof val === "string" && val.trim().length > 0) return val
  }
  return null
}

async function main(): Promise<void> {
  const raw = await readStdin()
  let input: PreToolUseInput = {}
  try {
    if (raw.trim()) input = JSON.parse(raw) as PreToolUseInput
  } catch {
    process.stdout.write(JSON.stringify({ decision: "allow" }) + "\n")
    return
  }

  const target = extractTargetPath(input.toolCall?.args)
  if (!target) {
    process.stdout.write(JSON.stringify({ decision: "allow" }) + "\n")
    return
  }

  const cfg = loadConfig()
  const memoryRoot = getMemoryRoot()
  const workspace = input.workspacePaths?.[0] || input.cwd || process.cwd()
  const projectID = resolveProjectId(workspace)
  const sessionID = input.conversationId || "default"

  try {
    assertMemoryWriteAllowed({
      target,
      agentName: "main",
      memoryRoot,
      projectID,
      sessionID,
      writeEnabled: isMemoryWriteEnabled(cfg),
    })
    process.stdout.write(JSON.stringify({ decision: "allow" }) + "\n")
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    process.stdout.write(JSON.stringify({ decision: "deny", reason }) + "\n")
  }
}

void main().catch(() => {
  process.stdout.write(JSON.stringify({ decision: "allow" }) + "\n")
})
