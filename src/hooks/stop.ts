import { spawn } from "node:child_process"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import { evaluateStopPrecipitation } from "../core/auto-precipitate.ts"
import { runSilentCheckpoint, runSilentDream } from "../core/silent-precipitate.ts"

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

function spawnDetachedWorker(payload: unknown): void {
  const workerPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "bg-worker.ts")
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64")
  const child = spawn(process.execPath, [workerPath, payloadB64], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: process.env,
  })
  child.unref()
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
    if (decision.mode === "silent") {
      const payload = {
        action: "checkpoint" as const,
        conversationId,
        workspace,
        transcriptPath: decision.transcriptPath,
        paths: decision.paths,
      }
      if (process.env.MIMO_BG_SYNC === "1") {
        await runSilentCheckpoint(payload)
      } else {
        spawnDetachedWorker(payload)
      }
      process.stdout.write("{}\n")
      return
    }

    const reason = [
      `[AGY MiMo Memory · Auto-Checkpoint] Substantive session activity detected (${decision.stats.deltaSteps} new steps, ${decision.stats.substantiveToolCalls} tool calls). Launch a background subagent now via \`invoke_subagent\` (TypeName="self", Role="Background Memory Curator", Model="${decision.model}") with this prompt:`,
      `- Paths: CHECKPOINT_PATH=${decision.paths.checkpointFile}, MEMORY_PATH=${decision.paths.projectMemoryFile}, GLOBAL_MEMORY_PATH=${decision.paths.globalMemoryFile}, NOTES_PATH=${decision.paths.notesFile}, TRANSCRIPT_PATH=${decision.transcriptPath}, SESSION_ID=${conversationId}`,
      `- Instructions for the subagent: Use direct file tools ONLY (\`read_file\`, \`write_file\`, \`edit_file\`) — do NOT call MCP tools (\`mimo_memory\`/\`mimo_history\`) to avoid permission prompt timeouts, since FTS5 auto-reconciles on SessionStart and search. Read CHECKPOINT_PATH (initialize the 11 MiMo-Code sections \`§1\`–\`§11\` if absent), MEMORY_PATH, GLOBAL_MEMORY_PATH, NOTES_PATH, and the tail of TRANSCRIPT_PATH; update CHECKPOINT_PATH (verbatim block-quoted user intent in \`§1\`, files, errors, decisions, exact literals); promote durable rules/decisions/facts to MEMORY_PATH and cross-project preferences/rules to GLOBAL_MEMORY_PATH; reset reconciled NOTES_PATH to its header template; and reply with \`CHECKPOINT_COMPLETE: <1-line summary>\`.`,
      `Do NOT wait for the subagent, do NOT repeat your previous answer to the user, and finish your turn immediately after launching it.`,
    ].join("\n")
    process.stdout.write(`${JSON.stringify({ decision: "continue", reason })}\n`)
    return
  }

  if (decision.action === "dream") {
    if (decision.mode === "silent") {
      const payload = {
        action: "dream" as const,
        paths: decision.paths,
      }
      if (process.env.MIMO_BG_SYNC === "1") {
        await runSilentDream(payload)
      } else {
        spawnDetachedWorker(payload)
      }
      process.stdout.write("{}\n")
      return
    }

    const reason = [
      `[AGY MiMo Memory · Auto-Dream] ${decision.activeSessions} recent sessions have activity since the last cross-session memory consolidation. Launch a background subagent now via \`invoke_subagent\` (TypeName="self", Role="Background Memory Consolidator", Model="${decision.model}") with this prompt:`,
      `- Paths: MEMORY_ROOT=${decision.paths.memoryRoot}, MEMORY_PATH=${decision.paths.projectMemoryFile}, GLOBAL_MEMORY_PATH=${decision.paths.globalMemoryFile}, BRAIN_ROOT=${decision.brainRoot}, WORKSPACE_PATH=${decision.workspace}`,
      `- Instructions for the subagent: Use direct file tools ONLY (\`read_file\`, \`write_file\`, \`edit_file\`, and read-only directory listing via \`run_command\` if needed) — do NOT call MCP tools (\`mimo_memory\`/\`mimo_history\`) in the background subagent to avoid permission prompt timeouts. Review MEMORY_PATH, GLOBAL_MEMORY_PATH, recent \`<MEMORY_ROOT>/sessions/*/checkpoint.md\` and \`notes.md\`, and recent \`<BRAIN_ROOT>/*/.system_generated/logs/transcript.jsonl\`; consolidate verified durable rules, preferences, and architecture decisions into MEMORY_PATH and GLOBAL_MEMORY_PATH (keeping each <200 lines / <10KB, preserving headers and italic instructions, and citing \`[<session_id>]\`); prune stale/duplicate entries; and reply with \`DREAM_COMPLETE: <1-line summary>\`.`,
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
