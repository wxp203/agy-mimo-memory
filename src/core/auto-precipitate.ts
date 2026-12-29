import * as fs from "node:fs"
import * as path from "node:path"
import { getAntigravityBrainRoot, getDataRoot, loadConfig } from "./config.ts"
import { bootstrapMemoryFiles, hasMeaningfulContent } from "./memory-service.ts"
import { resolveProjectId } from "./paths.ts"
import { isMemoryWriteEnabled } from "./write-gate.ts"

export interface SessionAutoState {
  lastStepCount: number
  lastCheckpointAt: number
  lastTriggeredAt: number
  projectId: string
}

export interface AutoState {
  version: 1
  lastDreamAt: number
  lastDreamTriggeredAt: number
  sessions: Record<string, SessionAutoState>
}

export interface TranscriptActivity {
  totalSteps: number
  deltaSteps: number
  substantiveToolCalls: number
  checkpointUpdatedInDelta: boolean
}

export interface StopEvaluationInput {
  conversationId: string
  workspace: string
  transcriptPath?: string
  terminationReason?: string
  fullyIdle?: boolean
  continuationActive?: boolean
  nowMs?: number
}

export type StopPrecipitationDecision =
  | { action: "none" }
  | {
      action: "checkpoint"
      mode: "silent" | "agent"
      model: string
      paths: ReturnType<typeof bootstrapMemoryFiles>
      transcriptPath: string
      stats: {
        totalSteps: number
        deltaSteps: number
        substantiveToolCalls: number
        notesPending: boolean
      }
    }
  | {
      action: "dream"
      mode: "silent" | "agent"
      model: string
      paths: ReturnType<typeof bootstrapMemoryFiles>
      brainRoot: string
      workspace: string
      activeSessions: number
    }

const NOISE_TOOLS = new Set([
  "update_focus",
  "update_steps",
  "mimo_memory",
  "mimo_history",
  "invoke_subagent",
  "send_message",
  "manage_subagents",
])

const THIRTY_DAYS_MS = 30 * 86_400_000

function getAutoStatePath(): string {
  return path.join(getDataRoot(), "auto-state.json")
}

function emptyAutoState(): AutoState {
  return {
    version: 1,
    lastDreamAt: 0,
    lastDreamTriggeredAt: 0,
    sessions: {},
  }
}

export function loadAutoState(): AutoState {
  const statePath = getAutoStatePath()
  try {
    const raw = fs.readFileSync(statePath, "utf8")
    const parsed = JSON.parse(raw) as Partial<AutoState>
    return {
      version: 1,
      lastDreamAt: typeof parsed.lastDreamAt === "number" ? parsed.lastDreamAt : 0,
      lastDreamTriggeredAt: typeof parsed.lastDreamTriggeredAt === "number" ? parsed.lastDreamTriggeredAt : 0,
      sessions: parsed.sessions && typeof parsed.sessions === "object" ? parsed.sessions : {},
    }
  } catch {
    return emptyAutoState()
  }
}

export function saveAutoState(state: AutoState, nowMs = Date.now()): void {
  const statePath = getAutoStatePath()
  const cutoff = nowMs - THIRTY_DAYS_MS
  const prunedSessions: Record<string, SessionAutoState> = {}
  for (const [sid, entry] of Object.entries(state.sessions)) {
    const lastActive = Math.max(entry.lastTriggeredAt || 0, entry.lastCheckpointAt || 0)
    if (lastActive === 0 || lastActive >= cutoff) {
      prunedSessions[sid] = entry
    }
  }
  const toSave: AutoState = {
    version: 1,
    lastDreamAt: state.lastDreamAt,
    lastDreamTriggeredAt: state.lastDreamTriggeredAt,
    sessions: prunedSessions,
  }
  fs.mkdirSync(path.dirname(statePath), { recursive: true })
  const tmpPath = `${statePath}.tmp-${process.pid}`
  fs.writeFileSync(tmpPath, JSON.stringify(toSave, null, 2) + "\n", "utf8")
  fs.renameSync(tmpPath, statePath)
}

function isCheckpointWriteCall(name: string, args: unknown): boolean {
  if (!args || typeof args !== "object") return false
  const rec = args as Record<string, unknown>

  if (name === "invoke_subagent") {
    const typeName = rec.TypeName
    const role = rec.Role
    return (
      typeName === "checkpoint-writer" ||
      typeName === "memory-dreamer" ||
      role === "Background Memory Curator" ||
      role === "Background Memory Consolidator"
    )
  }

  for (const key of ["Path", "TargetFile", "file_path", "path"]) {
    const val = rec[key]
    if (typeof val === "string") {
      const normalized = val.replaceAll("\\", "/").toLowerCase()
      if (normalized.endsWith("/checkpoint.md") || normalized === "checkpoint.md") {
        return true
      }
    }
  }
  return false
}

export function inspectTranscriptActivity(transcriptPath: string, sinceStepCount: number): TranscriptActivity {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) {
    return {
      totalSteps: 0,
      deltaSteps: 0,
      substantiveToolCalls: 0,
      checkpointUpdatedInDelta: false,
    }
  }

  let raw = ""
  try {
    raw = fs.readFileSync(transcriptPath, "utf8")
  } catch {
    return {
      totalSteps: 0,
      deltaSteps: 0,
      substantiveToolCalls: 0,
      checkpointUpdatedInDelta: false,
    }
  }

  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0)
  const totalSteps = lines.length
  const startIdx = Math.max(0, sinceStepCount)
  const deltaSteps = Math.max(0, totalSteps - startIdx)

  let substantiveToolCalls = 0
  let checkpointUpdatedInDelta = false

  for (let i = startIdx; i < lines.length; i++) {
    let step: { tool_calls?: Array<{ name?: string; args?: unknown }> }
    try {
      step = JSON.parse(lines[i]) as { tool_calls?: Array<{ name?: string; args?: unknown }> }
    } catch {
      continue
    }
    if (!Array.isArray(step.tool_calls)) continue
    for (const tc of step.tool_calls) {
      if (!tc || typeof tc.name !== "string") continue
      if (isCheckpointWriteCall(tc.name, tc.args)) {
        checkpointUpdatedInDelta = true
      }
      if (!NOISE_TOOLS.has(tc.name)) {
        substantiveToolCalls++
      }
    }
  }

  return {
    totalSteps,
    deltaSteps,
    substantiveToolCalls,
    checkpointUpdatedInDelta,
  }
}

export function countActiveSessionsSince(brainRoot: string, sinceMs: number): number {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(brainRoot, { withFileTypes: true })
  } catch {
    return 0
  }
  let count = 0
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const transcriptFile = path.join(brainRoot, entry.name, ".system_generated", "logs", "transcript.jsonl")
    try {
      const stat = fs.statSync(transcriptFile)
      if (stat.isFile() && stat.mtimeMs > sinceMs) {
        count++
      }
    } catch {
      // ignore missing transcript
    }
  }
  return count
}

export function evaluateStopPrecipitation(input: StopEvaluationInput): StopPrecipitationDecision {
  const cfg = loadConfig()
  if (!isMemoryWriteEnabled(cfg)) return { action: "none" }
  if (input.continuationActive === true) return { action: "none" }
  if (input.terminationReason && input.terminationReason !== "NO_TOOL_CALL") return { action: "none" }
  if (input.fullyIdle === false) return { action: "none" }

  const nowMs = input.nowMs ?? Date.now()
  const projectId = resolveProjectId(input.workspace)
  const paths = bootstrapMemoryFiles({ projectId, sessionId: input.conversationId })
  const brainRoot = getAntigravityBrainRoot()
  const transcriptPath =
    input.transcriptPath && input.transcriptPath.trim().length > 0
      ? input.transcriptPath
      : path.join(brainRoot, input.conversationId, ".system_generated", "logs", "transcript.jsonl")

  const state = loadAutoState()
  const prevSession = state.sessions[input.conversationId] ?? {
    lastStepCount: 0,
    lastCheckpointAt: 0,
    lastTriggeredAt: 0,
    projectId,
  }

  const activity = inspectTranscriptActivity(transcriptPath, prevSession.lastStepCount)
  if (activity.checkpointUpdatedInDelta) {
    state.sessions[input.conversationId] = {
      lastStepCount: activity.totalSteps,
      lastCheckpointAt: nowMs,
      lastTriggeredAt: prevSession.lastTriggeredAt,
      projectId,
    }
    saveAutoState(state, nowMs)
  }

  // Priority 1: auto_checkpoint
  const cpCfg = cfg.auto_checkpoint
  if ((cpCfg?.enabled ?? true) && !activity.checkpointUpdatedInDelta) {
    const minSteps = cpCfg?.min_steps ?? 8
    const minToolCalls = cpCfg?.min_tool_calls ?? 3
    const cooldownMinutes = cpCfg?.cooldown_minutes ?? 5
    const forceSteps = cpCfg?.force_steps ?? 25
    const model = cpCfg?.model ?? "flash"
    const mode = cpCfg?.mode ?? "silent"

    let notesPending = false
    try {
      if (fs.existsSync(paths.notesFile)) {
        notesPending = hasMeaningfulContent(fs.readFileSync(paths.notesFile, "utf8"))
      }
    } catch {
      notesPending = false
    }

    const meetsActivity =
      (activity.deltaSteps >= minSteps && activity.substantiveToolCalls >= minToolCalls) ||
      (notesPending && activity.deltaSteps >= 4)
    const cooldownOk =
      nowMs - (prevSession.lastTriggeredAt ?? 0) >= cooldownMinutes * 60_000 || activity.deltaSteps >= forceSteps

    if (meetsActivity && cooldownOk) {
      state.sessions[input.conversationId] = {
        lastStepCount: activity.totalSteps,
        lastCheckpointAt: prevSession.lastCheckpointAt ?? 0,
        lastTriggeredAt: nowMs,
        projectId,
      }
      saveAutoState(state, nowMs)
      return {
        action: "checkpoint",
        mode,
        model,
        paths,
        transcriptPath,
        stats: {
          totalSteps: activity.totalSteps,
          deltaSteps: activity.deltaSteps,
          substantiveToolCalls: activity.substantiveToolCalls,
          notesPending,
        },
      }
    }
  }

  // Priority 2: auto_dream
  const dreamCfg = cfg.auto_dream
  if ((dreamCfg?.enabled ?? true) && activity.totalSteps >= 2) {
    const intervalHours = dreamCfg?.interval_hours ?? 24
    const minSessions = dreamCfg?.min_sessions ?? 3
    const model = dreamCfg?.model ?? "flash"
    const mode = dreamCfg?.mode ?? "silent"
    const lastDreamRef = Math.max(state.lastDreamAt, state.lastDreamTriggeredAt)
    const intervalOk = nowMs - lastDreamRef >= intervalHours * 3_600_000

    if (intervalOk) {
      const activeSessions = countActiveSessionsSince(brainRoot, state.lastDreamAt)
      if (activeSessions >= minSessions) {
        state.lastDreamTriggeredAt = nowMs
        state.lastDreamAt = nowMs
        saveAutoState(state, nowMs)
        return {
          action: "dream",
          mode,
          model,
          paths,
          brainRoot,
          workspace: input.workspace,
          activeSessions,
        }
      }
    }
  }

  return { action: "none" }
}
