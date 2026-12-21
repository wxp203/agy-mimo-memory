import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import { spawnSync } from "node:child_process"

const PLUGIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mimo-memory-test-"))
const dataRoot = path.join(tmpRoot, "data")
const brainRoot = path.join(tmpRoot, "brain")
const demoProject = path.join(tmpRoot, "demo-project")
const env = {
  ...process.env,
  MIMO_MEMORY_DATA: dataRoot,
  MIMO_ANTIGRAVITY_BRAIN: brainRoot,
}

function runNode(scriptRel, stdinObj) {
  const res = spawnSync("node", [scriptRel], {
    cwd: PLUGIN_DIR,
    env,
    input: stdinObj !== undefined ? JSON.stringify(stdinObj) : undefined,
    encoding: "utf8",
  })
  if (res.status !== 0) {
    throw new Error(`Command failed (${scriptRel}): status=${res.status}\nstderr=${res.stderr}\nstdout=${res.stdout}`)
  }
  return res.stdout.trim()
}

try {
  // 1. Validate JSON manifests & ensure no hardcoded user paths
  for (const rel of ["plugin.json", "mcp_config.json", "hooks.json", "package.json"]) {
    const raw = fs.readFileSync(path.join(PLUGIN_DIR, rel), "utf8")
    JSON.parse(raw)
    assert.ok(!/C:\\Users\\/i.test(raw), `${rel} must not contain hardcoded Windows user paths`)
  }
  console.log("PASS 1: All JSON manifests parse cleanly and contain no hardcoded user paths")

  // 2. Test SessionStart hook
  const sessionStartOut = JSON.parse(
    runNode("src/hooks/session-start.ts", {
      conversationId: "conv-test-001",
      workspacePaths: [demoProject],
      cwd: demoProject,
      hookEventName: "SessionStart",
    }),
  )
  assert.ok(Array.isArray(sessionStartOut.injectSteps) && sessionStartOut.injectSteps.length === 1)
  const sysMsg = sessionStartOut.injectSteps[0].systemMessage.systemMessage
  assert.ok(sysMsg.includes("<system-reminder>"))
  assert.ok(sysMsg.includes("conv-test-001"))
  console.log("PASS 2: SessionStart hook bootstraps memory files and injects reminder")

  const projMemMatch = sysMsg.match(/- Project memory: (.+)/)
  assert.ok(projMemMatch, "Project memory path should be present")
  const projMemFile = projMemMatch[1].trim()
  const sessionDirMatch = sysMsg.match(/- Current session memory directory: (.+)\//)
  assert.ok(sessionDirMatch, "Session dir should be present")
  const sessionDir = sessionDirMatch[1].trim()

  fs.appendFileSync(
    projMemFile,
    "\n- 始终使用 pnpm 替代 npm 安装依赖，端口固定为 5433 (postgres://user@db.example.local:5433/app)\n- Architecture decision: adopt node:sqlite FTS5 with CJK unigram isolation.\n",
    "utf8",
  )

  const sessionStartOut2 = JSON.parse(
    runNode("src/hooks/session-start.ts", {
      conversationId: "conv-test-001",
      workspacePaths: [demoProject],
      cwd: demoProject,
      hookEventName: "SessionStart",
    }),
  )
  assert.ok(
    sessionStartOut2.injectSteps[0].systemMessage.systemMessage.includes("# Loaded Project Memory"),
    "Populated MEMORY.md should be auto-injected on session start",
  )
  console.log("PASS 3: SessionStart auto-loads populated MEMORY.md")

  // 3. Test PreToolUse write-guard hook
  const allowRes = JSON.parse(
    runNode("src/hooks/pre-tool-use.ts", {
      conversationId: "conv-test-001",
      workspacePaths: [demoProject],
      toolCall: { id: "t1", name: "edit_file", args: { Path: projMemFile } },
    }),
  )
  assert.equal(allowRes.decision, "allow")

  const denyInvalidScope = JSON.parse(
    runNode("src/hooks/pre-tool-use.ts", {
      conversationId: "conv-test-001",
      workspacePaths: [demoProject],
      toolCall: { id: "t2", name: "write_file", args: { Path: path.join(dataRoot, "memory", "scratch.md") } },
    }),
  )
  assert.equal(denyInvalidScope.decision, "deny")

  const denyReservedTask = JSON.parse(
    runNode("src/hooks/pre-tool-use.ts", {
      conversationId: "conv-test-001",
      workspacePaths: [demoProject],
      toolCall: { id: "t3", name: "write_file", args: { Path: path.join(sessionDir, "tasks", "T1", "progress.md") } },
    }),
  )
  assert.equal(denyReservedTask.decision, "deny")

  fs.writeFileSync(path.join(dataRoot, "config.json"), JSON.stringify({ memory: { disable_write: true } }), "utf8")
  const denyWriteDisabled = JSON.parse(
    runNode("src/hooks/pre-tool-use.ts", {
      conversationId: "conv-test-001",
      workspacePaths: [demoProject],
      toolCall: { id: "t4", name: "edit_file", args: { Path: projMemFile } },
    }),
  )
  assert.equal(denyWriteDisabled.decision, "deny")
  fs.unlinkSync(path.join(dataRoot, "config.json"))
  console.log("PASS 4: PreToolUse write-guard hook enforces scopes, reserved tasks, and disable_write")

  // 4. Create synthetic Antigravity transcript.jsonl
  const logsDir = path.join(brainRoot, "conv-hist-99", ".system_generated", "logs")
  fs.mkdirSync(logsDir, { recursive: true })
  const transcriptLines = [
    JSON.stringify({
      step_index: 0,
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      status: "DONE",
      created_at: "2026-12-21T01:00:00Z",
      content: "请帮我配置数据库连接字符串 postgres://user@db.example.local:5433/app 并记住使用 pnpm",
    }),
    JSON.stringify({
      step_index: 1,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-12-21T01:00:05Z",
      thinking: "User prefers pnpm and port 5433.",
      tool_calls: [{ id: "c1", name: "run_command", args: { CommandLine: "pnpm install" }, result: "ok" }],
    }),
  ]
  fs.writeFileSync(path.join(logsDir, "transcript.jsonl"), transcriptLines.join("\n") + "\n", "utf8")

  // 5. Test Stdio MCP server end-to-end
  const rpcRequests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "mimo_memory", arguments: { operation: "search", query: "替代 npm 端口 5433" } } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "mimo_memory", arguments: { operation: "info", workspace_path: demoProject } } },
    { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "mimo_history", arguments: { operation: "search", query: "数据库连接字符串" } } },
    { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "mimo_history", arguments: { operation: "around", message_id: "conv-hist-99:step:0", before: 0, after: 1 } } },
    { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "mimo_history", arguments: { operation: "get", part_id: "conv-hist-99:step:0:text", offset: 0, length: 20 } } },
  ]

  const mcpRes = spawnSync("node", ["src/mcp-server.ts"], {
    cwd: PLUGIN_DIR,
    env,
    input: rpcRequests.map((r) => JSON.stringify(r)).join("\n") + "\n",
    encoding: "utf8",
  })
  assert.equal(mcpRes.status, 0, `MCP server exited with ${mcpRes.status}: ${mcpRes.stderr}`)
  const responses = mcpRes.stdout
    .trim()
    .split(/\r?\n/)
    .map((l) => JSON.parse(l))

  const byId = new Map(responses.map((r) => [r.id, r]))
  assert.equal(byId.get(1).result.serverInfo.name, "agy-mimo-memory")
  assert.equal(byId.get(2).result.tools.length, 2)

  const memSearchText = byId.get(3).result.content[0].text
  assert.ok(memSearchText.includes("Found 1 match"))
  assert.ok(!memSearchText.includes("替 代"))

  const histSearchText = byId.get(5).result.content[0].text
  assert.ok(histSearchText.includes("conv-hist-99:step:0:text"))

  const histAroundText = byId.get(6).result.content[0].text
  assert.ok(histAroundText.includes(">>> message_id=conv-hist-99:step:0"))

  const histGetText = byId.get(7).result.content[0].text
  assert.ok(histGetText.includes("has_more=true"))

  console.log("PASS 5: MCP server (mimo_memory + mimo_history) all verified!")
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true })
}
