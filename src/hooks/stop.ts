import { evaluateStopPrecipitation } from "../core/auto-precipitate.ts"

interface StopHookInput {
  conversationId?: string
  workspacePaths?: string[]
  cwd?: string
  transcriptPath?: string
  terminationReason?: string
  fullyIdle?: boolean
  continuationActive?: boolean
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

async function main(): Promise<void> {
  const raw = await readStdin()
  let input: StopHookInput = {}
  try {
    if (raw.trim()) input = JSON.parse(raw) as StopHookInput
  } catch {
    process.stdout.write("{}\n")
    return
  }

  const conversationId = input.conversationId || "default"
  const workspace = input.workspacePaths?.[0] || input.cwd || process.cwd()

  const decision = evaluateStopPrecipitation({
    conversationId,
    workspace,
    transcriptPath: input.transcriptPath,
    terminationReason: input.terminationReason,
    fullyIdle: input.fullyIdle,
    continuationActive: input.continuationActive,
  })

  if (decision.action === "checkpoint") {
    const reason = [
      `[AGY MiMo Memory · Auto-Checkpoint] Substantive session activity detected (${decision.stats.deltaSteps} new steps, ${decision.stats.substantiveToolCalls} tool calls). Launch the \`checkpoint-writer\` subagent in the background now via \`invoke_subagent\` (TypeName="checkpoint-writer", Role="Background Memory Curator", Model="${decision.model}") with these exact paths:`,
      `- CHECKPOINT_PATH: ${decision.paths.checkpointFile}`,
      `- MEMORY_PATH: ${decision.paths.projectMemoryFile}`,
      `- GLOBAL_MEMORY_PATH: ${decision.paths.globalMemoryFile}`,
      `- NOTES_PATH: ${decision.paths.notesFile}`,
      `- TRANSCRIPT_PATH: ${decision.transcriptPath}`,
      `- SESSION_ID: ${conversationId}`,
      `Do NOT wait for the subagent, do NOT repeat your previous answer to the user, and finish your turn immediately after launching it.`,
    ].join("\n")
    process.stdout.write(`${JSON.stringify({ decision: "continue", reason })}\n`)
    return
  }

  if (decision.action === "dream") {
    const reason = [
      `[AGY MiMo Memory · Auto-Dream] ${decision.activeSessions} recent sessions have activity since the last cross-session memory consolidation. Launch the \`memory-dreamer\` subagent in the background now via \`invoke_subagent\` (TypeName="memory-dreamer", Role="Background Memory Consolidator", Model="${decision.model}") with these exact paths:`,
      `- MEMORY_ROOT: ${decision.paths.memoryRoot}`,
      `- MEMORY_PATH: ${decision.paths.projectMemoryFile}`,
      `- GLOBAL_MEMORY_PATH: ${decision.paths.globalMemoryFile}`,
      `- WORKSPACE_PATH: ${decision.workspace}`,
      `Do NOT wait for the subagent, do NOT repeat your previous answer to the user, and finish your turn immediately after launching it.`,
    ].join("\n")
    process.stdout.write(`${JSON.stringify({ decision: "continue", reason })}\n`)
    return
  }

  process.stdout.write("{}\n")
}

void main().catch(() => {
  process.stdout.write("{}\n")
})
