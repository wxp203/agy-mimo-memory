import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import type { MemoryWriteConfig } from "./write-gate.ts"

export interface AutoCheckpointConfig {
  enabled?: boolean
  mode?: "silent" | "agent"
  min_steps?: number
  min_tool_calls?: number
  cooldown_minutes?: number
  force_steps?: number
  model?: string
}

export interface AutoDreamConfig {
  enabled?: boolean
  mode?: "silent" | "agent"
  interval_hours?: number
  min_sessions?: number
  model?: string
}

export interface MimoMemoryConfig extends MemoryWriteConfig {
  memory?: {
    disable_write?: boolean
    cc_index?: boolean
  }
  checkpoint?: {
    memory_reconcile_on_search?: boolean
    memory_search_score_floor?: number
  }
  auto_checkpoint?: AutoCheckpointConfig
  auto_dream?: AutoDreamConfig
}

export interface ResolvedMimoMemoryConfig {
  memory: {
    disable_write: boolean
    cc_index: boolean
  }
  checkpoint: {
    memory_reconcile_on_search: boolean
    memory_search_score_floor: number
  }
  auto_checkpoint: {
    enabled: boolean
    mode: "silent" | "agent"
    min_steps: number
    min_tool_calls: number
    cooldown_minutes: number
    force_steps: number
    model: string
  }
  auto_dream: {
    enabled: boolean
    mode: "silent" | "agent"
    interval_hours: number
    min_sessions: number
    model: string
  }
}

export const DEFAULT_CONFIG: ResolvedMimoMemoryConfig = {
  memory: {
    disable_write: false,
    cc_index: false,
  },
  checkpoint: {
    memory_reconcile_on_search: true,
    memory_search_score_floor: 0.15,
  },
  auto_checkpoint: {
    enabled: true,
    mode: "silent",
    min_steps: 8,
    min_tool_calls: 3,
    cooldown_minutes: 5,
    force_steps: 25,
    model: "flash",
  },
  auto_dream: {
    enabled: true,
    mode: "silent",
    interval_hours: 24,
    min_sessions: 3,
    model: "flash",
  },
}

export function getDataRoot(): string {
  if (process.env.MIMO_MEMORY_DATA) return path.resolve(process.env.MIMO_MEMORY_DATA)
  if (process.env.PLUGIN_DATA) return path.resolve(process.env.PLUGIN_DATA)
  return path.join(os.homedir(), ".gemini", "config", "plugins", "agy-mimo-memory", "data")
}

export function getConfigPath(): string {
  return path.join(getDataRoot(), "config.json")
}

export function getMemoryRoot(): string {
  return path.join(getDataRoot(), "memory")
}

export function getDbPath(): string {
  if (process.env.MIMO_MEMORY_DB) return path.resolve(process.env.MIMO_MEMORY_DB)
  return path.join(getDataRoot(), "mimo-memory.db")
}

export function getCcBase(): string {
  return path.join(os.homedir(), ".claude", "projects")
}

export function getAntigravityBrainRoot(): string {
  if (process.env.MIMO_ANTIGRAVITY_BRAIN) return path.resolve(process.env.MIMO_ANTIGRAVITY_BRAIN)
  return path.join(os.homedir(), ".gemini", "antigravity", "brain")
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val)
}

function loadRawConfigObject(): Record<string, unknown> {
  try {
    const raw = fs.readFileSync(getConfigPath(), "utf8")
    const parsed = JSON.parse(raw) as unknown
    return isPlainObject(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export function loadConfig(): MimoMemoryConfig {
  return loadRawConfigObject() as MimoMemoryConfig
}

export function getResolvedConfig(): ResolvedMimoMemoryConfig {
  const raw = loadConfig()
  return {
    memory: {
      disable_write: raw.memory?.disable_write ?? DEFAULT_CONFIG.memory.disable_write,
      cc_index: raw.memory?.cc_index ?? DEFAULT_CONFIG.memory.cc_index,
    },
    checkpoint: {
      memory_reconcile_on_search:
        raw.checkpoint?.memory_reconcile_on_search ?? DEFAULT_CONFIG.checkpoint.memory_reconcile_on_search,
      memory_search_score_floor:
        raw.checkpoint?.memory_search_score_floor ?? DEFAULT_CONFIG.checkpoint.memory_search_score_floor,
    },
    auto_checkpoint: {
      enabled: raw.auto_checkpoint?.enabled ?? DEFAULT_CONFIG.auto_checkpoint.enabled,
      mode: raw.auto_checkpoint?.mode === "agent" ? "agent" : DEFAULT_CONFIG.auto_checkpoint.mode,
      min_steps: raw.auto_checkpoint?.min_steps ?? DEFAULT_CONFIG.auto_checkpoint.min_steps,
      min_tool_calls: raw.auto_checkpoint?.min_tool_calls ?? DEFAULT_CONFIG.auto_checkpoint.min_tool_calls,
      cooldown_minutes: raw.auto_checkpoint?.cooldown_minutes ?? DEFAULT_CONFIG.auto_checkpoint.cooldown_minutes,
      force_steps: raw.auto_checkpoint?.force_steps ?? DEFAULT_CONFIG.auto_checkpoint.force_steps,
      model: raw.auto_checkpoint?.model?.trim() || DEFAULT_CONFIG.auto_checkpoint.model,
    },
    auto_dream: {
      enabled: raw.auto_dream?.enabled ?? DEFAULT_CONFIG.auto_dream.enabled,
      mode: raw.auto_dream?.mode === "agent" ? "agent" : DEFAULT_CONFIG.auto_dream.mode,
      interval_hours: raw.auto_dream?.interval_hours ?? DEFAULT_CONFIG.auto_dream.interval_hours,
      min_sessions: raw.auto_dream?.min_sessions ?? DEFAULT_CONFIG.auto_dream.min_sessions,
      model: raw.auto_dream?.model?.trim() || DEFAULT_CONFIG.auto_dream.model,
    },
  }
}

function readBool(obj: Record<string, unknown>, key: string, fallback: boolean, pathLabel: string): boolean {
  if (!(key in obj) || obj[key] === undefined) return fallback
  if (typeof obj[key] !== "boolean") {
    throw new Error(`${pathLabel}.${key} must be a boolean`)
  }
  return obj[key]
}

function readMode(
  obj: Record<string, unknown>,
  key: string,
  fallback: "silent" | "agent",
  pathLabel: string,
): "silent" | "agent" {
  if (!(key in obj) || obj[key] === undefined) return fallback
  if (obj[key] !== "silent" && obj[key] !== "agent") {
    throw new Error(`${pathLabel}.${key} must be "silent" or "agent"`)
  }
  return obj[key]
}

function readInt(
  obj: Record<string, unknown>,
  key: string,
  fallback: number,
  min: number,
  max: number,
  pathLabel: string,
): number {
  if (!(key in obj) || obj[key] === undefined) return fallback
  const val = obj[key]
  if (typeof val !== "number" || !Number.isFinite(val) || !Number.isInteger(val) || val < min || val > max) {
    throw new Error(`${pathLabel}.${key} must be an integer between ${min} and ${max}`)
  }
  return val
}

function readFloat(
  obj: Record<string, unknown>,
  key: string,
  fallback: number,
  min: number,
  max: number,
  pathLabel: string,
): number {
  if (!(key in obj) || obj[key] === undefined) return fallback
  const val = obj[key]
  if (typeof val !== "number" || !Number.isFinite(val) || val < min || val > max) {
    throw new Error(`${pathLabel}.${key} must be a number between ${min} and ${max}`)
  }
  return val
}

function readModel(obj: Record<string, unknown>, key: string, fallback: string, pathLabel: string): string {
  if (!(key in obj) || obj[key] === undefined) return fallback
  const val = obj[key]
  if (typeof val !== "string" || val.trim().length === 0 || val.trim().length > 100) {
    throw new Error(`${pathLabel}.${key} must be a non-empty string`)
  }
  return val.trim()
}

export function validateAndSaveConfig(
  input: unknown,
): { ok: true; config: ResolvedMimoMemoryConfig; configPath: string } | { ok: false; error: string } {
  if (!isPlainObject(input)) {
    return { ok: false, error: "config must be a JSON object" }
  }

  try {
    const existingRaw = loadRawConfigObject()
    const base = getResolvedConfig()

    const memIn = input.memory === undefined ? {} : input.memory
    const cpIn = input.checkpoint === undefined ? {} : input.checkpoint
    const acpIn = input.auto_checkpoint === undefined ? {} : input.auto_checkpoint
    const adIn = input.auto_dream === undefined ? {} : input.auto_dream

    if (!isPlainObject(memIn)) throw new Error("memory must be an object")
    if (!isPlainObject(cpIn)) throw new Error("checkpoint must be an object")
    if (!isPlainObject(acpIn)) throw new Error("auto_checkpoint must be an object")
    if (!isPlainObject(adIn)) throw new Error("auto_dream must be an object")

    const resolved: ResolvedMimoMemoryConfig = {
      memory: {
        disable_write: readBool(memIn, "disable_write", base.memory.disable_write, "memory"),
        cc_index: readBool(memIn, "cc_index", base.memory.cc_index, "memory"),
      },
      checkpoint: {
        memory_reconcile_on_search: readBool(
          cpIn,
          "memory_reconcile_on_search",
          base.checkpoint.memory_reconcile_on_search,
          "checkpoint",
        ),
        memory_search_score_floor: readFloat(
          cpIn,
          "memory_search_score_floor",
          base.checkpoint.memory_search_score_floor,
          0,
          1,
          "checkpoint",
        ),
      },
      auto_checkpoint: {
        enabled: readBool(acpIn, "enabled", base.auto_checkpoint.enabled, "auto_checkpoint"),
        mode: readMode(acpIn, "mode", base.auto_checkpoint.mode, "auto_checkpoint"),
        min_steps: readInt(acpIn, "min_steps", base.auto_checkpoint.min_steps, 1, 200, "auto_checkpoint"),
        min_tool_calls: readInt(
          acpIn,
          "min_tool_calls",
          base.auto_checkpoint.min_tool_calls,
          0,
          100,
          "auto_checkpoint",
        ),
        cooldown_minutes: readInt(
          acpIn,
          "cooldown_minutes",
          base.auto_checkpoint.cooldown_minutes,
          1,
          1440,
          "auto_checkpoint",
        ),
        force_steps: readInt(acpIn, "force_steps", base.auto_checkpoint.force_steps, 1, 500, "auto_checkpoint"),
        model: readModel(acpIn, "model", base.auto_checkpoint.model, "auto_checkpoint"),
      },
      auto_dream: {
        enabled: readBool(adIn, "enabled", base.auto_dream.enabled, "auto_dream"),
        mode: readMode(adIn, "mode", base.auto_dream.mode, "auto_dream"),
        interval_hours: readInt(adIn, "interval_hours", base.auto_dream.interval_hours, 1, 720, "auto_dream"),
        min_sessions: readInt(adIn, "min_sessions", base.auto_dream.min_sessions, 1, 100, "auto_dream"),
        model: readModel(adIn, "model", base.auto_dream.model, "auto_dream"),
      },
    }

    const toWrite: Record<string, unknown> = {
      ...existingRaw,
      memory: {
        ...(isPlainObject(existingRaw.memory) ? existingRaw.memory : {}),
        ...resolved.memory,
      },
      checkpoint: {
        ...(isPlainObject(existingRaw.checkpoint) ? existingRaw.checkpoint : {}),
        ...resolved.checkpoint,
      },
      auto_checkpoint: {
        ...(isPlainObject(existingRaw.auto_checkpoint) ? existingRaw.auto_checkpoint : {}),
        ...resolved.auto_checkpoint,
      },
      auto_dream: {
        ...(isPlainObject(existingRaw.auto_dream) ? existingRaw.auto_dream : {}),
        ...resolved.auto_dream,
      },
    }

    const configPath = getConfigPath()
    fs.mkdirSync(path.dirname(configPath), { recursive: true })
    const tmpPath = `${configPath}.tmp-${process.pid}-${Date.now()}`
    fs.writeFileSync(tmpPath, JSON.stringify(toWrite, null, 2) + "\n", "utf8")
    fs.renameSync(tmpPath, configPath)

    return { ok: true, config: resolved, configPath }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
