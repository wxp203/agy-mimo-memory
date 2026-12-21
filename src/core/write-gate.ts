// Ported directly from XiaomiMiMo/MiMo-Code packages/cli/src/memory/write-gate.ts
export type MemoryWriteConfig = {
  memory?: {
    disable_write?: boolean
  }
}

export function isMemoryWriteEnabled(cfg: MemoryWriteConfig | undefined): boolean {
  return cfg?.memory?.disable_write !== true
}
