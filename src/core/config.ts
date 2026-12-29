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

export function getDataRoot(): string {
  if (process.env.MIMO_MEMORY_DATA) return path.resolve(process.env.MIMO_MEMORY_DATA)
  if (process.env.PLUGIN_DATA) return path.resolve(process.env.PLUGIN_DATA)
  return path.join(os.homedir(), ".gemini", "config", "plugins", "agy-mimo-memory", "data")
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

export function loadConfig(): MimoMemoryConfig {
  const cfgPath = path.join(getDataRoot(), "config.json")
  try {
    const raw = fs.readFileSync(cfgPath, "utf8")
    return JSON.parse(raw) as MimoMemoryConfig
  } catch {
    return {}
  }
}
