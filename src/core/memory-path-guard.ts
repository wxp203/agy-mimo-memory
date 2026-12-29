// Ported directly from XiaomiMiMo/MiMo-Code packages/cli/src/tool/memory-path-guard.ts
import * as path from "node:path"

const VALID_SCOPES = ["global", "projects", "sessions"] as const
const TASK_ID_RE = /^T\d+(\.\d+)*$/

function pathContains(root: string, child: string): boolean {
  const r = process.platform === "win32" ? path.resolve(root).toLowerCase() : path.resolve(root)
  const c = process.platform === "win32" ? path.resolve(child).toLowerCase() : path.resolve(child)
  const normalizedRoot = r.endsWith(path.sep) ? r.slice(0, -1) : r
  return c === normalizedRoot || c.startsWith(normalizedRoot + path.sep)
}

function isCheckpointWriterAllowed(parts: string[]): boolean {
  if (parts[0] === "global") {
    return parts.length === 2 && parts[1].toLowerCase() === "memory.md"
  }

  if (parts.length < 3) return false

  if (parts[0] === "projects") {
    if (parts.length !== 3) return false
    const file = parts[2]
    if (!file.endsWith(".md")) return false
    const lower = file.toLowerCase()
    return lower === "memory.md" || lower.startsWith("memory-")
  }

  if (parts[0] === "sessions") {
    const rest = parts.slice(2)
    if (rest.length === 1) {
      const file = rest[0]
      if (!file.endsWith(".md")) return false
      return file === "checkpoint.md" || file === "notes.md" || file.startsWith("checkpoint-")
    }
    if (rest.length === 3 && rest[0] === "tasks") {
      return TASK_ID_RE.test(rest[1]) && rest[2].endsWith(".md")
    }
    return false
  }

  return false
}

function formatMainAgentHelp(memoryFile: string, notesFile: string, target: string): string {
  return (
    `Memory writes go under <memoryRoot>/<scope>/<scope_id>/<key>.md (scope: global | projects | sessions). You attempted: ${target}.\n` +
    `\n` +
    `Canonical main-agent paths (copy verbatim):\n` +
    `  ${memoryFile}\n` +
    `    Edit ## Rules / ## Architecture decisions / ## Discovered durable knowledge.\n` +
    `  ${notesFile}\n` +
    `    Append \`## [turn N · ISO-Z]\` entries for free-form scratch.\n` +
    `\n` +
    `Other free-form <key>.md under a valid scope dir are also allowed.\n` +
    `checkpoint.md, task progress, and memory-/checkpoint-<topic>.md spillovers are checkpoint-writer's domain.`
  )
}

function isReservedForCheckpointWriter(parts: string[]): boolean {
  if (parts[0] !== "sessions" || parts.length < 4) return false
  if (parts[2] === "tasks") return true
  return false
}

export function assertMemoryWriteAllowed(input: {
  target: string
  agentName: string
  memoryRoot: string
  projectID: string
  sessionID: string
  taskId?: string
  writeEnabled?: boolean
}): void {
  const { agentName, projectID, sessionID } = input
  const target = path.resolve(input.target)
  const memoryRoot = path.resolve(input.memoryRoot)
  const memoryFile = path.join(memoryRoot, "projects", projectID, "MEMORY.md")
  const notesFile = path.join(memoryRoot, "sessions", sessionID, "notes.md")
  const checkpointFile = path.join(memoryRoot, "sessions", sessionID, "checkpoint.md")
  const taskMemDir = path.join(memoryRoot, "sessions", sessionID, "tasks")

  if (!pathContains(memoryRoot, target)) return

  if (input.writeEnabled === false) {
    throw new Error(
      `Memory WRITING is disabled: config \`memory.disable_write\` is true, so no new memory may be written.\n` +
        `Refused: ${target}.\n` +
        `Do NOT retry with another memory path — every path under ${memoryRoot} is refused while writing is off.\n` +
        `Existing memory is still READABLE: the \`mimo_memory\` search tool works and you can read files under ${memoryRoot} directly.\n` +
        `To re-enable, set \`memory.disable_write: false\` in config.`,
    )
  }

  const rel = path.relative(memoryRoot, target)
  const parts = rel.split(path.sep)

  if (parts.length < 2) {
    throw new Error(formatMainAgentHelp(memoryFile, notesFile, target))
  }
  const scope = parts[0]
  if (!VALID_SCOPES.includes(scope as (typeof VALID_SCOPES)[number])) {
    throw new Error(formatMainAgentHelp(memoryFile, notesFile, target))
  }

  if (agentName === "checkpoint-writer") {
    if (!isCheckpointWriterAllowed(parts)) {
      throw new Error(
        `Path '${rel}' is not in the checkpoint-writer allowlist.\n` +
          `Writer may only write to:\n` +
          `  ${memoryFile}                           — project memory (or memory-<topic>.md spillover)\n` +
          `  ${checkpointFile}                       — session checkpoint (or checkpoint-<topic>.md spillover)\n` +
          `  ${taskMemDir}/<task_id>/*.md            — per-task narratives (any .md filename)\n` +
          `You attempted: ${target}.`,
      )
    }
    return
  }

  if (isReservedForCheckpointWriter(parts)) {
    if (
      input.taskId &&
      parts[2] === "tasks" &&
      parts[3] === input.taskId &&
      parts.length >= 5 &&
      parts[parts.length - 1].endsWith(".md")
    ) {
      return
    }
    throw new Error(
      `Path '${rel}' is reserved for the checkpoint-writer subagent.\n` +
        `Main agent writes to:\n` +
        `  ${memoryFile}\n` +
        `  ${notesFile}\n` +
        `Subagent bound to task <TID> may write to tasks/<TID>/*.md.\n` +
        `You attempted: ${target}.`,
    )
  }
}
