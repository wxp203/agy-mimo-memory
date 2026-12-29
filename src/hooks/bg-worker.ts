import { runSilentCheckpoint, runSilentDream } from "../core/silent-precipitate.ts"
import type { bootstrapMemoryFiles } from "../core/memory-service.ts"

type BgWorkerPayload =
  | {
      action: "checkpoint"
      conversationId: string
      workspace: string
      transcriptPath: string
      paths: ReturnType<typeof bootstrapMemoryFiles>
    }
  | {
      action: "dream"
      paths: ReturnType<typeof bootstrapMemoryFiles>
    }

async function main(): Promise<void> {
  const b64 = process.argv[2]
  if (!b64) return
  const payload = JSON.parse(Buffer.from(b64, "base64").toString("utf8")) as BgWorkerPayload
  if (payload.action === "checkpoint") {
    await runSilentCheckpoint(payload)
  } else if (payload.action === "dream") {
    await runSilentDream(payload)
  }
}

void main()
  .catch(() => {})
  .finally(() => {
    process.exit(0)
  })
