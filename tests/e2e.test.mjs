import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import { spawnSync } from "node:child_process"
import { assertMemoryWriteAllowed } from "../src/core/memory-path-guard.ts"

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

function runNode(scriptRel, stdinObj, extraEnv = {}) {
  const res = spawnSync("node", [scriptRel], {
    cwd: PLUGIN_DIR,
    env: { ...env, ...extraEnv },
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
  const globalMemMatch = sysMsg.match(/- Global memory: (.+)/)
  assert.ok(globalMemMatch, "Global memory path should be present")
  const globalMemFile = globalMemMatch[1].trim()
  const sessionDirMatch = sysMsg.match(/- Current session memory directory: (.+)\//)
  assert.ok(sessionDirMatch, "Session dir should be present")
  const sessionDir = sessionDirMatch[1].trim()
  const checkpointMatch = sysMsg.match(/- Session checkpoint: (.+)/)
  assert.ok(checkpointMatch, "Session checkpoint path should be present")
  const checkpointFile = checkpointMatch[1].trim()

  fs.appendFileSync(
    projMemFile,
    "\n- 始终使用 pnpm 替代 npm 安装依赖，端口固定为 5433 (postgres://user@db.example.local:5433/app)\n- Architecture decision: adopt node:sqlite FTS5 with CJK unigram isolation.\n",
    "utf8",
  )
  fs.writeFileSync(
    checkpointFile,
    "# Session Checkpoint\n\n## §1 Active intent\n> \"Test checkpoint auto-loading\"\n",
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
  const sysMsg2 = sessionStartOut2.injectSteps[0].systemMessage.systemMessage
  assert.ok(
    sysMsg2.includes("# Loaded Project Memory"),
    "Populated MEMORY.md should be auto-injected on session start",
  )
  assert.ok(
    sysMsg2.includes("# Loaded Session Checkpoint"),
    "Populated checkpoint.md should be auto-injected on session start",
  )
  console.log("PASS 3: SessionStart auto-loads populated MEMORY.md and checkpoint.md")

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

  assertMemoryWriteAllowed({
    target: globalMemFile,
    agentName: "checkpoint-writer",
    memoryRoot: path.join(dataRoot, "memory"),
    projectID: "ignored",
    sessionID: "conv-test-001",
    writeEnabled: true,
  })
  console.log("PASS 4: PreToolUse write-guard hook enforces scopes, reserved tasks, disable_write, and global MEMORY.md for checkpoint-writer")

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
  assert.ok(byId.get(1).result.capabilities.resources, "initialize must advertise resources capability")
  const toolsList = byId.get(2).result.tools
  assert.equal(toolsList.length, 6)
  const settingsTool = toolsList.find((t) => t.name === "mimo_settings")
  assert.ok(settingsTool, "mimo_settings entrypoint tool must exist")
  assert.equal(settingsTool._meta?.ui?.resourceUri, "ui://agy-mimo-memory/settings.html")
  const entrypoints = settingsTool._meta?.["com.google.antigravity/ui"]?.entrypoints ?? []
  assert.ok(entrypoints.some((e) => e.type === "aux_pane"), "mimo_settings must declare aux_pane entrypoint")
  assert.ok(entrypoints.some((e) => e.type === "global"), "mimo_settings must declare global entrypoint")
  for (const appOnly of ["mimo_settings_get", "mimo_settings_save", "mimo_settings_reconcile"]) {
    const tool = toolsList.find((t) => t.name === appOnly)
    assert.ok(tool, `${appOnly} must exist`)
    assert.deepEqual(tool._meta?.ui?.visibility, ["app"], `${appOnly} must be app-only`)
  }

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

  // 6. Test Stop hook (auto-checkpoint + auto-dream + guard rails)
  const makeTranscript = (convId, stepCount, substantiveCalls) => {
    const dir = path.join(brainRoot, convId, ".system_generated", "logs")
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, "transcript.jsonl")
    const lines = []
    for (let i = 0; i < stepCount; i++) {
      const toolCalls =
        i < substantiveCalls
          ? [{ id: `tc_${i}`, name: "run_command", args: { CommandLine: `echo ${i}` }, result: "ok" }]
          : []
      lines.push(
        JSON.stringify({
          step_index: i,
          source: i === 0 ? "USER_EXPLICIT" : "MODEL",
          type: i === 0 ? "USER_INPUT" : "PLANNER_RESPONSE",
          status: "DONE",
          created_at: "2026-12-29T02:00:00Z",
          content: i === 0 ? "Implement feature X and remember our rule" : `Step ${i}`,
          tool_calls: toolCalls,
        }),
      )
    }
    fs.writeFileSync(file, lines.join("\n") + "\n", "utf8")
    return file
  }

  // Only conv-hist-99 exists in brainRoot so far (1 session < min_sessions=3)
  const trivialTranscript = makeTranscript("conv-stop-trivial", 2, 1)
  const stopTrivial = JSON.parse(
    runNode("src/hooks/stop.ts", {
      conversationId: "conv-stop-trivial",
      workspacePaths: [demoProject],
      transcriptPath: trivialTranscript,
      terminationReason: "NO_TOOL_CALL",
      fullyIdle: true,
      continuationActive: false,
    }),
  )
  assert.deepEqual(stopTrivial, {}, "Trivial session below threshold should not trigger precipitation")

  // Active transcript (8 steps, 3 substantive tool calls)
  const activeTranscript = makeTranscript("conv-stop-active", 8, 3)

  // Guard rails: continuationActive, non-NO_TOOL_CALL, fullyIdle=false, disable_write=true
  assert.deepEqual(
    JSON.parse(
      runNode("src/hooks/stop.ts", {
        conversationId: "conv-stop-active",
        workspacePaths: [demoProject],
        transcriptPath: activeTranscript,
        terminationReason: "NO_TOOL_CALL",
        fullyIdle: true,
        continuationActive: true,
      }),
    ),
    {},
    "continuationActive=true must suppress Stop precipitation",
  )

  assert.deepEqual(
    JSON.parse(
      runNode("src/hooks/stop.ts", {
        conversationId: "conv-stop-active",
        workspacePaths: [demoProject],
        transcriptPath: activeTranscript,
        terminationReason: "ERROR",
        fullyIdle: true,
        continuationActive: false,
      }),
    ),
    {},
    "terminationReason=ERROR must suppress Stop precipitation",
  )

  assert.deepEqual(
    JSON.parse(
      runNode("src/hooks/stop.ts", {
        conversationId: "conv-stop-active",
        workspacePaths: [demoProject],
        transcriptPath: activeTranscript,
        terminationReason: "NO_TOOL_CALL",
        fullyIdle: false,
        continuationActive: false,
      }),
    ),
    {},
    "fullyIdle=false must suppress Stop precipitation",
  )

  fs.writeFileSync(path.join(dataRoot, "config.json"), JSON.stringify({ memory: { disable_write: true } }), "utf8")
  assert.deepEqual(
    JSON.parse(
      runNode("src/hooks/stop.ts", {
        conversationId: "conv-stop-active",
        workspacePaths: [demoProject],
        transcriptPath: activeTranscript,
        terminationReason: "NO_TOOL_CALL",
        fullyIdle: true,
        continuationActive: false,
      }),
    ),
    {},
    "memory.disable_write=true must suppress Stop precipitation",
  )
  fs.unlinkSync(path.join(dataRoot, "config.json"))

  // Test default "silent" mode first (zero foreground interruption, writes checkpoint/rules/notes silently)
  const silentConv = "conv-stop-silent"
  const silentDir = path.join(brainRoot, silentConv, ".system_generated", "logs")
  fs.mkdirSync(silentDir, { recursive: true })
  const silentTranscript = path.join(silentDir, "transcript.jsonl")
  const silentLines = []
  for (let i = 0; i < 8; i++) {
    const toolCalls =
      i === 1
        ? [{ id: "tc_w1", name: "write_file", args: { Path: path.join(demoProject, "src", "demo.ts") }, result: "ok" }]
        : i < 4
          ? [{ id: `tc_${i}`, name: "run_command", args: { CommandLine: `echo ${i}` }, result: "ok" }]
          : []
    silentLines.push(
      JSON.stringify({
        step_index: i,
        source: i === 0 ? "USER_EXPLICIT" : "MODEL",
        type: i === 0 ? "USER_INPUT" : "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-29T02:00:00Z",
        content: i === 0 ? "<USER_REQUEST>\n记住：始终使用 pnpm 测试\n</USER_REQUEST>" : `Step ${i}`,
        tool_calls: toolCalls,
      }),
    )
  }
  fs.writeFileSync(silentTranscript, silentLines.join("\n") + "\n", "utf8")

  // Seed a note in conv-stop-silent/notes.md to verify silent reconciliation
  const silentNotesPath = path.join(dataRoot, "memory", "sessions", silentConv, "notes.md")
  fs.mkdirSync(path.dirname(silentNotesPath), { recursive: true })
  fs.writeFileSync(silentNotesPath, "# Session notes\n_Scratchpad_\n\n## [turn 1 · 2026-12-29T02:00:00Z]\nSilent note item\n", "utf8")

  const stopSilentRes = JSON.parse(
    runNode(
      "src/hooks/stop.ts",
      {
        conversationId: silentConv,
        workspacePaths: [demoProject],
        transcriptPath: silentTranscript,
        terminationReason: "NO_TOOL_CALL",
        fullyIdle: true,
        continuationActive: false,
      },
      { MIMO_BG_SYNC: "1" },
    ),
  )
  assert.deepEqual(stopSilentRes, {}, "Default silent mode must return {} without interrupting chat")

  const silentCheckpointPath = path.join(dataRoot, "memory", "sessions", silentConv, "checkpoint.md")
  assert.ok(fs.existsSync(silentCheckpointPath), "Silent checkpoint should create checkpoint.md")
  const silentCheckpointBody = fs.readFileSync(silentCheckpointPath, "utf8")
  assert.ok(silentCheckpointBody.includes("记住：始终使用 pnpm 测试"), "Silent checkpoint should record §1 intent")
  assert.ok(silentCheckpointBody.includes("demo.ts"), "Silent checkpoint should record §6 modified file")
  assert.ok(silentCheckpointBody.includes("Silent note item"), "Silent checkpoint should reconcile notes.md into §11")

  const resetNotesBody = fs.readFileSync(silentNotesPath, "utf8")
  assert.ok(!resetNotesBody.includes("Silent note item"), "Silent checkpoint should reset reconciled notes.md")

  const updatedProjMem = fs.readFileSync(projMemFile, "utf8")
  assert.ok(updatedProjMem.includes("记住：始终使用 pnpm 测试"), "Silent checkpoint should promote explicit rule to project MEMORY.md")
  console.log("PASS 6: Default silent Stop mode persists checkpoint, rules, and notes with zero chat interruption!")

  // 7. Test opt-in "agent" mode (Stop continuation + cooldown + auto-dream)
  fs.writeFileSync(
    path.join(dataRoot, "config.json"),
    JSON.stringify({ auto_checkpoint: { mode: "agent" }, auto_dream: { mode: "agent" } }),
    "utf8",
  )

  const stopCheckpoint = JSON.parse(
    runNode("src/hooks/stop.ts", {
      conversationId: "conv-stop-active",
      workspacePaths: [demoProject],
      transcriptPath: activeTranscript,
      terminationReason: "NO_TOOL_CALL",
      fullyIdle: true,
      continuationActive: false,
    }),
  )
  assert.equal(stopCheckpoint.decision, "continue")
  assert.ok(stopCheckpoint.reason.includes('TypeName="self"'), "Stop hook should dispatch TypeName=self")
  assert.ok(stopCheckpoint.reason.includes("Background Memory Curator"), "Stop hook should set Role=Background Memory Curator")
  assert.ok(stopCheckpoint.reason.includes("GLOBAL_MEMORY_PATH"), "Stop hook should include GLOBAL_MEMORY_PATH")
  assert.ok(stopCheckpoint.reason.includes("do NOT call MCP"), "Stop hook should forbid MCP calls in background subagent")

  // Disable auto_dream momentarily to verify checkpoint cooldown
  fs.writeFileSync(
    path.join(dataRoot, "config.json"),
    JSON.stringify({ auto_checkpoint: { mode: "agent" }, auto_dream: { enabled: false } }),
    "utf8",
  )
  const stopCooldown = JSON.parse(
    runNode("src/hooks/stop.ts", {
      conversationId: "conv-stop-active",
      workspacePaths: [demoProject],
      transcriptPath: activeTranscript,
      terminationReason: "NO_TOOL_CALL",
      fullyIdle: true,
      continuationActive: false,
    }),
  )
  assert.deepEqual(stopCooldown, {}, "Immediate second Stop must return {} due to watermark/cooldown")

  fs.writeFileSync(
    path.join(dataRoot, "config.json"),
    JSON.stringify({ auto_checkpoint: { mode: "agent" }, auto_dream: { mode: "agent" } }),
    "utf8",
  )

  // Now brainRoot has >=3 sessions; trigger auto-dream via conv-stop-trivial
  const stopDream = JSON.parse(
    runNode("src/hooks/stop.ts", {
      conversationId: "conv-stop-trivial",
      workspacePaths: [demoProject],
      transcriptPath: trivialTranscript,
      terminationReason: "NO_TOOL_CALL",
      fullyIdle: true,
      continuationActive: false,
    }),
  )
  assert.equal(stopDream.decision, "continue")
  assert.ok(stopDream.reason.includes('TypeName="self"'), "Stop hook should dispatch TypeName=self for dream")
  assert.ok(stopDream.reason.includes("Background Memory Consolidator"), "Stop hook should set Role=Background Memory Consolidator")
  assert.ok(stopDream.reason.includes("BRAIN_ROOT="), "Stop hook should include BRAIN_ROOT for dream")

  const stopDreamRepeat = JSON.parse(
    runNode("src/hooks/stop.ts", {
      conversationId: "conv-stop-trivial",
      workspacePaths: [demoProject],
      transcriptPath: trivialTranscript,
      terminationReason: "NO_TOOL_CALL",
      fullyIdle: true,
      continuationActive: false,
    }),
  )
  assert.deepEqual(stopDreamRepeat, {}, "Immediate second Stop after auto-dream must return {}")

  console.log("PASS 7: Opt-in agent Stop mode (auto-checkpoint, auto-dream, watermark/cooldown) verified!")

  // 8. Test MCP App resource & settings tools
  const cfgPath = path.join(dataRoot, "config.json")
  if (fs.existsSync(cfgPath)) fs.unlinkSync(cfgPath)

  const appRpcRequests = [
    { jsonrpc: "2.0", id: 10, method: "initialize", params: {} },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 11, method: "resources/list" },
    { jsonrpc: "2.0", id: 12, method: "resources/read", params: { uri: "ui://agy-mimo-memory/settings.html" } },
    { jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "mimo_settings", arguments: {} } },
    {
      jsonrpc: "2.0",
      id: 14,
      method: "tools/call",
      params: {
        name: "mimo_settings_save",
        arguments: {
          config: {
            memory: { disable_write: true, cc_index: true },
            auto_checkpoint: { mode: "agent", min_steps: 12 },
          },
        },
      },
    },
    {
      jsonrpc: "2.0",
      id: 15,
      method: "tools/call",
      params: {
        name: "mimo_settings_save",
        arguments: {
          config: {
            auto_checkpoint: { min_steps: 0 },
          },
        },
      },
    },
    { jsonrpc: "2.0", id: 16, method: "tools/call", params: { name: "mimo_settings_get", arguments: {} } },
    { jsonrpc: "2.0", id: 17, method: "tools/call", params: { name: "mimo_settings_reconcile", arguments: {} } },
  ]

  const appMcpRes = spawnSync("node", ["src/mcp-server.ts"], {
    cwd: PLUGIN_DIR,
    env,
    input: appRpcRequests.map((r) => JSON.stringify(r)).join("\n") + "\n",
    encoding: "utf8",
  })
  assert.equal(appMcpRes.status, 0, `MCP App server exited with ${appMcpRes.status}: ${appMcpRes.stderr}`)
  const appResponses = new Map(
    appMcpRes.stdout
      .trim()
      .split(/\r?\n/)
      .map((l) => JSON.parse(l))
      .map((r) => [r.id, r]),
  )

  const resList = appResponses.get(11).result.resources
  assert.equal(resList.length, 1)
  assert.equal(resList[0].uri, "ui://agy-mimo-memory/settings.html")
  assert.equal(resList[0].mimeType, "text/html;profile=mcp-app")

  const resRead = appResponses.get(12).result.contents
  assert.equal(resRead.length, 1)
  assert.equal(resRead[0].mimeType, "text/html;profile=mcp-app")
  assert.ok(resRead[0].text.includes("<script>") && resRead[0].text.length > 1000, "Bundled UI HTML must be non-empty")

  const openRes = appResponses.get(13).result
  assert.equal(openRes.structuredContent.config.auto_checkpoint.mode, "silent")
  assert.ok(typeof openRes.structuredContent.status.sessionCount === "number")

  const saveOk = appResponses.get(14).result
  assert.equal(saveOk.isError, undefined)
  assert.equal(saveOk.structuredContent.ok, true)
  assert.equal(saveOk.structuredContent.config.auto_checkpoint.mode, "agent")
  assert.equal(saveOk.structuredContent.config.auto_checkpoint.min_steps, 12)
  assert.equal(saveOk.structuredContent.config.memory.disable_write, true)

  const saveInvalid = appResponses.get(15).result
  assert.equal(saveInvalid.isError, true)
  assert.equal(saveInvalid.structuredContent.ok, false)

  const getAfterSave = appResponses.get(16).result
  assert.equal(getAfterSave.structuredContent.config.auto_checkpoint.mode, "agent")
  assert.equal(getAfterSave.structuredContent.config.memory.cc_index, true)
  assert.equal(getAfterSave.structuredContent.config.memory.disable_write, true)

  const savedDisk = JSON.parse(fs.readFileSync(cfgPath, "utf8"))
  assert.equal(savedDisk.auto_checkpoint.mode, "agent")
  assert.equal(savedDisk.memory.disable_write, true)

  const reconcileRes = appResponses.get(17).result
  assert.equal(reconcileRes.structuredContent.ok, true)
  assert.ok(typeof reconcileRes.structuredContent.reconcileResult.indexed === "number")

  console.log("PASS 8: MCP App UI resource, settings get/save validation, and reconcile verified!")
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true })
}
