// Ported directly from XiaomiMiMo/MiMo-Code packages/cli/src/memory/fts-query.ts
import { buildSearchIndexText } from "./search-text.ts"

export function buildFtsQuery(raw: string): string | null {
  const tokens =
    raw
      .match(/[\p{L}\p{N}_]+/gu)
      ?.map((t) => t.trim())
      .filter(Boolean) ?? []
  if (tokens.length === 0) return null
  const quoted = tokens.map((t) => `"${buildSearchIndexText(t).replaceAll('"', '""')}"`)
  return quoted.join(" OR ")
}
