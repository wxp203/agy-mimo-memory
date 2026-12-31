import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps"

type Mode = "silent" | "agent"

interface ConfigData {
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
    mode: Mode
    min_steps: number
    min_tool_calls: number
    cooldown_minutes: number
    force_steps: number
    model: string
  }
  auto_dream: {
    enabled: boolean
    mode: Mode
    interval_hours: number
    min_sessions: number
    model: string
  }
}

interface SnapshotPayload {
  config: ConfigData
  defaults: ConfigData
  configPath: string
  dataRoot: string
  memoryRoot: string
  dbPath: string
  status: {
    dbSizeBytes: number
    lastDreamAt: number
    sessionCount: number
    memoryFilesCount: number
  }
  reconcileResult?: {
    indexed: number
    pruned: number
  }
  ok?: boolean
  error?: string
}

type Lang = "zh" | "en"

const TEXT = {
  zh: {
    title: "AGY MiMo Memory 设置",
    subtitle: "调整自动检查点、跨会话整理与检索安全；保存到 config.json 后立即对下一轮生效。",
    save: "保存更改",
    saving: "正在保存…",
    discard: "放弃更改",
    resetDefaults: "恢复默认",
    saved: "已保存并生效",
    unsaved: "有未保存的更改",
    invalid: "请修正标红的数值后再保存",
    loading: "正在读取配置与状态…",
    saveFailed: "保存失败：",
    reconcileDone: "索引已重建",
    writesPausedNotice: "全局写入已停用（disable_write = true）：自动检查点、自动 Dream 与记忆写入都会暂停，仅保留搜索与读取。",
    statusGroup: "运行状态与索引",
    lastDream: "上次 Dream 整理",
    never: "尚未运行",
    trackedSessions: "已追踪会话",
    memoryFiles: "记忆文档数",
    dbSize: "索引库大小",
    configFile: "配置文件：",
    reconcileBtn: "立即重建 FTS5 索引",
    reconcilingBtn: "重建中…",
    refreshBtn: "刷新状态",
    autoCheckpointGroup: "自动检查点（Auto-Checkpoint）",
    acpEnabled: "启用自动检查点",
    acpEnabledHint: "在每轮对话结束（Stop hook）检查步数与工具调用量，达标后沉淀会话快照与规则。",
    acpMode: "触发模式",
    acpModeHint: "silent：纯本地规则零消耗静默写入；agent：由后台子代理总结完整 11 节检查点。",
    modeSilent: "silent（静默·零消耗）",
    modeAgent: "agent（AI 总结）",
    acpMinSteps: "最少新增步数",
    acpMinStepsHint: "距上次检查点新增达到这么多步才考虑触发（1–200）。",
    acpMinTools: "最少实质工具调用",
    acpMinToolsHint: "非噪声工具调用次数阈值；设为 0 表示不限制工具调用数（0–100）。",
    acpCooldown: "冷却时间",
    acpCooldownHint: "同一会话两次自动检查点之间的最小间隔（1–1440 分钟）。",
    acpForceSteps: "强制触发步数",
    acpForceStepsHint: "新增步数达到该上限时忽略冷却时间立即触发（1–500）。",
    acpModel: "Agent 模式模型",
    acpModelHint: "仅当触发模式为 agent 时生效；后台子代理使用的模型。",
    autoDreamGroup: "跨会话整理（Auto-Dream）",
    adEnabled: "启用自动 Dream",
    adEnabledHint: "定期回看近期多个会话，提炼长期规则与决策到 MEMORY.md，并清理过期内容。",
    adMode: "触发模式",
    adModeHint: "silent：静默对账并更新索引；agent：调度 memory-dreamer 深度跨会话整理。",
    adInterval: "触发间隔",
    adIntervalHint: "距上次 Dream 满这么多小时后才允许再次触发（1–720 小时）。",
    adMinSessions: "最少活跃会话数",
    adMinSessionsHint: "间隔期内至少有这么多活跃会话才触发整理（1–100）。",
    adModel: "Agent 模式模型",
    adModelHint: "仅当触发模式为 agent 时生效；后台整理子代理使用的模型。",
    searchSafetyGroup: "检索与写入安全",
    reconcileOnSearch: "搜索前同步磁盘变更",
    reconcileOnSearchHint: "调用 mimo_memory 搜索前自动对账 Markdown 文件变化；关闭可加快搜索。",
    scoreFloor: "BM25 相对分数阈值",
    scoreFloorHint: "相对于最高命中分的过滤比例（0–1，例如 0.15 表示过滤低于最高分 15% 的结果）。",
    ccIndex: "索引 Claude Code 记忆",
    ccIndexHint: "额外索引 ~/.claude/projects 下的记忆文件到 cc 作用域。",
    disableWrite: "停用所有记忆写入",
    disableWriteHint: "开启后禁止写入、自动沉淀与记忆修改，仅保留检索和历史回溯。",
    unitSteps: "步",
    unitCalls: "次",
    unitMinutes: "分钟",
    unitHours: "小时",
    unitSessions: "个",
    footerNote: "提示：如需修改已保存的数值范围之外的高级路径，可通过环境变量 MIMO_MEMORY_DATA 或直接编辑 config.json。",
  },
  en: {
    title: "AGY MiMo Memory Settings",
    subtitle: "Configure automatic checkpoints, cross-session consolidation, and search safety. Saved directly to config.json.",
    save: "Save Changes",
    saving: "Saving…",
    discard: "Discard",
    resetDefaults: "Reset Defaults",
    saved: "Saved and applied",
    unsaved: "Unsaved changes",
    invalid: "Fix highlighted fields before saving",
    loading: "Loading configuration and status…",
    saveFailed: "Save failed: ",
    reconcileDone: "FTS5 index reconciled",
    writesPausedNotice: "Global write pause is active (disable_write = true): automatic checkpoints, Dream, and memory writes are paused. Search and read remain available.",
    statusGroup: "Runtime Status & Index",
    lastDream: "Last Dream",
    never: "Never",
    trackedSessions: "Tracked Sessions",
    memoryFiles: "Memory Files",
    dbSize: "Database Size",
    configFile: "Config file: ",
    reconcileBtn: "Reconcile FTS5 Now",
    reconcilingBtn: "Reconciling…",
    refreshBtn: "Refresh",
    autoCheckpointGroup: "Auto-Checkpoint",
    acpEnabled: "Enable auto-checkpoint",
    acpEnabledHint: "Evaluate activity on Stop hook and persist session state when thresholds are met.",
    acpMode: "Precipitation mode",
    acpModeHint: "silent: zero-token local extractor; agent: background subagent writes full 11-section summary.",
    modeSilent: "silent (Local · 0 tokens)",
    modeAgent: "agent (AI summary)",
    acpMinSteps: "Minimum delta steps",
    acpMinStepsHint: "Minimum new steps since the last checkpoint before triggering (1–200).",
    acpMinTools: "Minimum tool calls",
    acpMinToolsHint: "Minimum substantive tool calls required (0–100).",
    acpCooldown: "Cooldown",
    acpCooldownHint: "Minimum wait between auto-checkpoints in the same session (1–1440 min).",
    acpForceSteps: "Force trigger steps",
    acpForceStepsHint: "Bypass cooldown once delta steps reach this threshold (1–500).",
    acpModel: "Agent mode model",
    acpModelHint: "Model used when precipitation mode is set to agent.",
    autoDreamGroup: "Auto-Dream (Cross-Session Consolidation)",
    adEnabled: "Enable auto-dream",
    adEnabledHint: "Periodically consolidate durable rules and decisions across recent sessions.",
    adMode: "Dream mode",
    adModeHint: "silent: reconcile index quietly; agent: run memory-dreamer subagent.",
    adInterval: "Interval",
    adIntervalHint: "Minimum hours elapsed since the last Dream run (1–720).",
    adMinSessions: "Minimum active sessions",
    adMinSessionsHint: "Minimum sessions active since last Dream before running (1–100).",
    adModel: "Agent mode model",
    adModelHint: "Model used when Dream mode is set to agent.",
    searchSafetyGroup: "Search & Write Safety",
    reconcileOnSearch: "Reconcile disk changes before search",
    reconcileOnSearchHint: "Sync Markdown changes into FTS5 before running mimo_memory search.",
    scoreFloor: "BM25 relative score floor",
    scoreFloorHint: "Filter results scoring below this fraction of the top match (0–1).",
    ccIndex: "Index Claude Code memory",
    ccIndexHint: "Also index ~/.claude/projects memory files under the cc scope.",
    disableWrite: "Disable all memory writes",
    disableWriteHint: "Block all memory writes and automatic precipitation while keeping search and history active.",
    unitSteps: "steps",
    unitCalls: "calls",
    unitMinutes: "min",
    unitHours: "hr",
    unitSessions: "sessions",
    footerNote: "Tip: Data directory can be overridden via MIMO_MEMORY_DATA.",
  },
} as const

const MODEL_OPTIONS = [
  { value: "flash", label: "flash" },
  { value: "flash_lite", label: "flash_lite" },
  { value: "inherit", label: "inherit" },
  { value: "pro", label: "pro" },
]

interface State {
  lang: Lang
  snapshot: SnapshotPayload | null
  draft: ConfigData | null
  rawInputs: Record<string, string>
  saving: boolean
  reconciling: boolean
  statusKind: "neutral" | "dirty" | "success" | "error"
  statusMsg: string
  loadError: string
}

const state: State = {
  lang: "zh",
  snapshot: null,
  draft: null,
  rawInputs: {},
  saving: false,
  reconciling: false,
  statusKind: "neutral",
  statusMsg: "",
  loadError: "",
}

function t(key: keyof (typeof TEXT)["zh"]): string {
  return TEXT[state.lang][key]
}

function cloneConfig(cfg: ConfigData): ConfigData {
  return JSON.parse(JSON.stringify(cfg)) as ConfigData
}

function syncRawInputsFromConfig(cfg: ConfigData): Record<string, string> {
  return {
    "auto_checkpoint.min_steps": String(cfg.auto_checkpoint.min_steps),
    "auto_checkpoint.min_tool_calls": String(cfg.auto_checkpoint.min_tool_calls),
    "auto_checkpoint.cooldown_minutes": String(cfg.auto_checkpoint.cooldown_minutes),
    "auto_checkpoint.force_steps": String(cfg.auto_checkpoint.force_steps),
    "auto_dream.interval_hours": String(cfg.auto_dream.interval_hours),
    "auto_dream.min_sessions": String(cfg.auto_dream.min_sessions),
    "checkpoint.memory_search_score_floor": String(cfg.checkpoint.memory_search_score_floor),
  }
}

function getValidationErrors(): Record<string, boolean> {
  const errors: Record<string, boolean> = {}
  const checkInt = (key: string, min: number, max: number) => {
    const raw = (state.rawInputs[key] ?? "").trim()
    const num = Number(raw)
    if (!raw || !Number.isFinite(num) || !Number.isInteger(num) || num < min || num > max) {
      errors[key] = true
    }
  }
  const checkFloat = (key: string, min: number, max: number) => {
    const raw = (state.rawInputs[key] ?? "").trim()
    const num = Number(raw)
    if (!raw || !Number.isFinite(num) || num < min || num > max) {
      errors[key] = true
    }
  }

  checkInt("auto_checkpoint.min_steps", 1, 200)
  checkInt("auto_checkpoint.min_tool_calls", 0, 100)
  checkInt("auto_checkpoint.cooldown_minutes", 1, 1440)
  checkInt("auto_checkpoint.force_steps", 1, 500)
  checkInt("auto_dream.interval_hours", 1, 720)
  checkInt("auto_dream.min_sessions", 1, 100)
  checkFloat("checkpoint.memory_search_score_floor", 0, 1)
  return errors
}

function isDirty(): boolean {
  if (!state.snapshot || !state.draft) return false
  const saved = state.snapshot.config
  const d = state.draft
  const savedRaw = syncRawInputsFromConfig(saved)
  for (const k of Object.keys(savedRaw)) {
    if ((state.rawInputs[k] ?? "").trim() !== savedRaw[k]) return true
  }
  return (
    d.memory.disable_write !== saved.memory.disable_write ||
    d.memory.cc_index !== saved.memory.cc_index ||
    d.checkpoint.memory_reconcile_on_search !== saved.checkpoint.memory_reconcile_on_search ||
    d.auto_checkpoint.enabled !== saved.auto_checkpoint.enabled ||
    d.auto_checkpoint.mode !== saved.auto_checkpoint.mode ||
    d.auto_checkpoint.model !== saved.auto_checkpoint.model ||
    d.auto_dream.enabled !== saved.auto_dream.enabled ||
    d.auto_dream.mode !== saved.auto_dream.mode ||
    d.auto_dream.model !== saved.auto_dream.model
  )
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatTime(ms: number): string {
  if (!ms || ms <= 0) return t("never")
  try {
    return new Date(ms).toLocaleString(state.lang === "zh" ? "zh-CN" : "en-US", {
      hour12: false,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return new Date(ms).toISOString()
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean | number | undefined | null>,
  ...children: Array<Node | string | null | undefined>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue
      if (v === true) {
        node.setAttribute(k, "")
      } else {
        node.setAttribute(k, String(v))
      }
    }
  }
  for (const child of children) {
    if (child === undefined || child === null) continue
    node.append(typeof child === "string" ? document.createTextNode(child) : child)
  }
  return node
}

function makeSwitchRow(opts: {
  id: string
  label: string
  hint: string
  checked: boolean
  disabled: boolean
  onToggle: (next: boolean) => void
}): HTMLElement {
  const btn = el(
    "button",
    {
      id: opts.id,
      type: "button",
      role: "switch",
      "aria-checked": opts.checked ? "true" : "false",
      "aria-labelledby": `${opts.id}-label`,
      "aria-describedby": `${opts.id}-hint`,
      class: `switch${opts.checked ? " is-on" : ""}`,
      disabled: opts.disabled,
    },
    el("span", { class: "switch-knob", "aria-hidden": "true" }),
  )
  btn.addEventListener("click", () => opts.onToggle(!opts.checked))

  return el(
    "div",
    { class: "row" },
    el(
      "div",
      { class: "row-copy" },
      el("label", { id: `${opts.id}-label`, for: opts.id, class: "row-label" }, opts.label),
      el("p", { id: `${opts.id}-hint`, class: "row-hint" }, opts.hint),
    ),
    el("div", { class: "row-control" }, btn),
  )
}

function makeModeRow(opts: {
  id: string
  label: string
  hint: string
  value: Mode
  disabled: boolean
  onChange: (next: Mode) => void
}): HTMLElement {
  const silentBtn = el(
    "button",
    {
      type: "button",
      class: `seg-btn${opts.value === "silent" ? " is-active" : ""}`,
      disabled: opts.disabled,
      "aria-pressed": opts.value === "silent" ? "true" : "false",
    },
    t("modeSilent"),
  )
  silentBtn.addEventListener("click", () => opts.onChange("silent"))

  const agentBtn = el(
    "button",
    {
      type: "button",
      class: `seg-btn${opts.value === "agent" ? " is-active" : ""}`,
      disabled: opts.disabled,
      "aria-pressed": opts.value === "agent" ? "true" : "false",
    },
    t("modeAgent"),
  )
  agentBtn.addEventListener("click", () => opts.onChange("agent"))

  return el(
    "div",
    { class: "row" },
    el(
      "div",
      { class: "row-copy" },
      el("span", { id: `${opts.id}-label`, class: "row-label" }, opts.label),
      el("p", { id: `${opts.id}-hint`, class: "row-hint" }, opts.hint),
    ),
    el("div", { class: "row-control" }, el("div", { class: "segmented", role: "group", "aria-labelledby": `${opts.id}-label` }, silentBtn, agentBtn)),
  )
}

function makeNumberRow(opts: {
  id: string
  fieldKey: string
  label: string
  hint: string
  min: number
  max: number
  step: number
  unit?: string
  hasError: boolean
  disabled: boolean
  onInput: (raw: string) => void
}): HTMLElement {
  const input = el("input", {
    id: opts.id,
    type: "number",
    min: opts.min,
    max: opts.max,
    step: opts.step,
    class: "input",
    value: state.rawInputs[opts.fieldKey] ?? "",
    "aria-invalid": opts.hasError ? "true" : "false",
    "aria-labelledby": `${opts.id}-label`,
    "aria-describedby": `${opts.id}-hint`,
    disabled: opts.disabled,
  }) as HTMLInputElement

  input.addEventListener("input", () => {
    opts.onInput(input.value)
  })

  return el(
    "div",
    { class: "row" },
    el(
      "div",
      { class: "row-copy" },
      el("label", { id: `${opts.id}-label`, for: opts.id, class: "row-label" }, opts.label),
      el("p", { id: `${opts.id}-hint`, class: "row-hint" }, opts.hint),
      opts.hasError ? el("p", { class: "row-error" }, `${opts.min} – ${opts.max}`) : null,
    ),
    el(
      "div",
      { class: "row-control" },
      input,
      opts.unit ? el("span", { class: "unit" }, opts.unit) : null,
    ),
  )
}

function makeModelRow(opts: {
  id: string
  label: string
  hint: string
  value: string
  disabled: boolean
  onChange: (next: string) => void
}): HTMLElement {
  const options = [...MODEL_OPTIONS]
  if (opts.value && !options.some((o) => o.value === opts.value)) {
    options.unshift({ value: opts.value, label: opts.value })
  }

  const select = el(
    "select",
    {
      id: opts.id,
      class: "select",
      "aria-labelledby": `${opts.id}-label`,
      "aria-describedby": `${opts.id}-hint`,
      disabled: opts.disabled,
    },
    ...options.map((opt) => {
      const o = el("option", { value: opt.value }, opt.label) as HTMLOptionElement
      if (opt.value === opts.value) o.selected = true
      return o
    }),
  ) as HTMLSelectElement

  select.addEventListener("change", () => opts.onChange(select.value))

  return el(
    "div",
    { class: "row" },
    el(
      "div",
      { class: "row-copy" },
      el("label", { id: `${opts.id}-label`, for: opts.id, class: "row-label" }, opts.label),
      el("p", { id: `${opts.id}-hint`, class: "row-hint" }, opts.hint),
    ),
    el("div", { class: "row-control" }, select),
  )
}

function buildConfigForSave(): ConfigData {
  const d = cloneConfig(state.draft!)
  d.auto_checkpoint.min_steps = Number(state.rawInputs["auto_checkpoint.min_steps"].trim())
  d.auto_checkpoint.min_tool_calls = Number(state.rawInputs["auto_checkpoint.min_tool_calls"].trim())
  d.auto_checkpoint.cooldown_minutes = Number(state.rawInputs["auto_checkpoint.cooldown_minutes"].trim())
  d.auto_checkpoint.force_steps = Number(state.rawInputs["auto_checkpoint.force_steps"].trim())
  d.auto_dream.interval_hours = Number(state.rawInputs["auto_dream.interval_hours"].trim())
  d.auto_dream.min_sessions = Number(state.rawInputs["auto_dream.min_sessions"].trim())
  d.checkpoint.memory_search_score_floor = Number(state.rawInputs["checkpoint.memory_search_score_floor"].trim())
  return d
}

const app = new App({ name: "AGY MiMo Memory", version: "1.0.0" }, {})

function render(): void {
  const root = document.getElementById("app")
  if (!root) return

  // Preserve active input focus/selection across lightweight re-renders if needed
  const activeId = document.activeElement instanceof HTMLElement ? document.activeElement.id : ""
  const activeTag = document.activeElement instanceof HTMLElement ? document.activeElement.tagName : ""

  root.innerHTML = ""

  if (!state.snapshot || !state.draft) {
    if (state.loadError) {
      root.append(el("p", { class: "notice is-error" }, state.loadError))
    } else {
      root.append(el("p", { class: "notice" }, t("loading")))
    }
    return
  }

  const errors = getValidationErrors()
  const hasInvalid = Object.keys(errors).length > 0
  const dirty = isDirty()

  let statusClass = "status-pill"
  let statusText = state.statusMsg
  if (hasInvalid) {
    statusClass += " is-error"
    statusText = t("invalid")
  } else if (state.statusKind === "error") {
    statusClass += " is-error"
  } else if (state.statusKind === "success" && !dirty) {
    statusClass += " is-success"
  } else if (dirty) {
    statusClass += " is-dirty"
    statusText = t("unsaved")
  }

  const discardBtn = dirty
    ? el("button", { type: "button", class: "btn", disabled: state.saving }, t("discard"))
    : null
  if (discardBtn) {
    discardBtn.addEventListener("click", () => {
      if (!state.snapshot) return
      state.draft = cloneConfig(state.snapshot.config)
      state.rawInputs = syncRawInputsFromConfig(state.draft)
      state.statusKind = "neutral"
      state.statusMsg = ""
      render()
    })
  }

  const resetBtn = el("button", { type: "button", class: "btn", disabled: state.saving }, t("resetDefaults"))
  resetBtn.addEventListener("click", () => {
    if (!state.snapshot) return
    state.draft = cloneConfig(state.snapshot.defaults)
    state.rawInputs = syncRawInputsFromConfig(state.draft)
    state.statusKind = "neutral"
    state.statusMsg = ""
    render()
  })

  const saveBtn = el(
    "button",
    {
      type: "button",
      class: "btn is-primary",
      disabled: state.saving || !dirty || hasInvalid,
    },
    state.saving ? t("saving") : t("save"),
  )
  saveBtn.addEventListener("click", () => {
    void handleSave()
  })

  const header = el(
    "header",
    { class: "header" },
    el(
      "div",
      { class: "heading" },
      el("h1", null, t("title")),
      el("p", { class: "subtitle" }, t("subtitle")),
    ),
    el(
      "div",
      { class: "actions" },
      el("span", { class: statusClass, role: "status", "aria-live": "polite" }, statusText),
      discardBtn,
      resetBtn,
      saveBtn,
    ),
  )

  const writesPausedNotice = state.snapshot.config.memory.disable_write
    ? el("p", { class: "notice is-warning", role: "status" }, t("writesPausedNotice"))
    : null

  // Status group
  const reconcileBtn = el(
    "button",
    { type: "button", class: "btn", disabled: state.reconciling || state.saving },
    state.reconciling ? t("reconcilingBtn") : t("reconcileBtn"),
  )
  reconcileBtn.addEventListener("click", () => {
    void handleReconcile()
  })

  const refreshBtn = el("button", { type: "button", class: "btn", disabled: state.reconciling || state.saving }, t("refreshBtn"))
  refreshBtn.addEventListener("click", () => {
    void handleRefresh()
  })

  const st = state.snapshot.status
  const statusGroup = el(
    "fieldset",
    { class: "group" },
    el("legend", null, t("statusGroup")),
    el(
      "div",
      { class: "status-grid" },
      el("div", { class: "stat-item" }, el("div", { class: "stat-label" }, t("lastDream")), el("div", { class: "stat-value" }, formatTime(st.lastDreamAt))),
      el("div", { class: "stat-item" }, el("div", { class: "stat-label" }, t("trackedSessions")), el("div", { class: "stat-value" }, String(st.sessionCount))),
      el("div", { class: "stat-item" }, el("div", { class: "stat-label" }, t("memoryFiles")), el("div", { class: "stat-value" }, String(st.memoryFilesCount))),
      el("div", { class: "stat-item" }, el("div", { class: "stat-label" }, t("dbSize")), el("div", { class: "stat-value" }, formatBytes(st.dbSizeBytes))),
    ),
    el(
      "div",
      { class: "status-footer" },
      el("span", { class: "path-text" }, `${t("configFile")}${state.snapshot.configPath}`),
      el("div", { class: "status-btns" }, refreshBtn, reconcileBtn),
    ),
  )

  const d = state.draft
  const updateField = (fn: () => void, fullRender = true) => {
    state.statusKind = "neutral"
    state.statusMsg = ""
    fn()
    if (fullRender) {
      render()
    } else {
      updateHeaderAndErrorsOnly()
    }
  }

  const acpGroup = el(
    "fieldset",
    { class: "group" },
    el("legend", null, t("autoCheckpointGroup")),
    makeSwitchRow({
      id: "acp-enabled",
      label: t("acpEnabled"),
      hint: t("acpEnabledHint"),
      checked: d.auto_checkpoint.enabled,
      disabled: state.saving,
      onToggle: (next) => updateField(() => { d.auto_checkpoint.enabled = next }),
    }),
    makeModeRow({
      id: "acp-mode",
      label: t("acpMode"),
      hint: t("acpModeHint"),
      value: d.auto_checkpoint.mode,
      disabled: state.saving,
      onChange: (next) => updateField(() => { d.auto_checkpoint.mode = next }),
    }),
    makeNumberRow({
      id: "acp-min-steps",
      fieldKey: "auto_checkpoint.min_steps",
      label: t("acpMinSteps"),
      hint: t("acpMinStepsHint"),
      min: 1,
      max: 200,
      step: 1,
      unit: t("unitSteps"),
      hasError: Boolean(errors["auto_checkpoint.min_steps"]),
      disabled: state.saving,
      onInput: (raw) => updateField(() => { state.rawInputs["auto_checkpoint.min_steps"] = raw }, false),
    }),
    makeNumberRow({
      id: "acp-min-tools",
      fieldKey: "auto_checkpoint.min_tool_calls",
      label: t("acpMinTools"),
      hint: t("acpMinToolsHint"),
      min: 0,
      max: 100,
      step: 1,
      unit: t("unitCalls"),
      hasError: Boolean(errors["auto_checkpoint.min_tool_calls"]),
      disabled: state.saving,
      onInput: (raw) => updateField(() => { state.rawInputs["auto_checkpoint.min_tool_calls"] = raw }, false),
    }),
    makeNumberRow({
      id: "acp-cooldown",
      fieldKey: "auto_checkpoint.cooldown_minutes",
      label: t("acpCooldown"),
      hint: t("acpCooldownHint"),
      min: 1,
      max: 1440,
      step: 1,
      unit: t("unitMinutes"),
      hasError: Boolean(errors["auto_checkpoint.cooldown_minutes"]),
      disabled: state.saving,
      onInput: (raw) => updateField(() => { state.rawInputs["auto_checkpoint.cooldown_minutes"] = raw }, false),
    }),
    makeNumberRow({
      id: "acp-force-steps",
      fieldKey: "auto_checkpoint.force_steps",
      label: t("acpForceSteps"),
      hint: t("acpForceStepsHint"),
      min: 1,
      max: 500,
      step: 1,
      unit: t("unitSteps"),
      hasError: Boolean(errors["auto_checkpoint.force_steps"]),
      disabled: state.saving,
      onInput: (raw) => updateField(() => { state.rawInputs["auto_checkpoint.force_steps"] = raw }, false),
    }),
    makeModelRow({
      id: "acp-model",
      label: t("acpModel"),
      hint: t("acpModelHint"),
      value: d.auto_checkpoint.model,
      disabled: state.saving,
      onChange: (next) => updateField(() => { d.auto_checkpoint.model = next }),
    }),
  )

  const adGroup = el(
    "fieldset",
    { class: "group" },
    el("legend", null, t("autoDreamGroup")),
    makeSwitchRow({
      id: "ad-enabled",
      label: t("adEnabled"),
      hint: t("adEnabledHint"),
      checked: d.auto_dream.enabled,
      disabled: state.saving,
      onToggle: (next) => updateField(() => { d.auto_dream.enabled = next }),
    }),
    makeModeRow({
      id: "ad-mode",
      label: t("adMode"),
      hint: t("adModeHint"),
      value: d.auto_dream.mode,
      disabled: state.saving,
      onChange: (next) => updateField(() => { d.auto_dream.mode = next }),
    }),
    makeNumberRow({
      id: "ad-interval",
      fieldKey: "auto_dream.interval_hours",
      label: t("adInterval"),
      hint: t("adIntervalHint"),
      min: 1,
      max: 720,
      step: 1,
      unit: t("unitHours"),
      hasError: Boolean(errors["auto_dream.interval_hours"]),
      disabled: state.saving,
      onInput: (raw) => updateField(() => { state.rawInputs["auto_dream.interval_hours"] = raw }, false),
    }),
    makeNumberRow({
      id: "ad-min-sessions",
      fieldKey: "auto_dream.min_sessions",
      label: t("adMinSessions"),
      hint: t("adMinSessionsHint"),
      min: 1,
      max: 100,
      step: 1,
      unit: t("unitSessions"),
      hasError: Boolean(errors["auto_dream.min_sessions"]),
      disabled: state.saving,
      onInput: (raw) => updateField(() => { state.rawInputs["auto_dream.min_sessions"] = raw }, false),
    }),
    makeModelRow({
      id: "ad-model",
      label: t("adModel"),
      hint: t("adModelHint"),
      value: d.auto_dream.model,
      disabled: state.saving,
      onChange: (next) => updateField(() => { d.auto_dream.model = next }),
    }),
  )

  const safetyGroup = el(
    "fieldset",
    { class: "group" },
    el("legend", null, t("searchSafetyGroup")),
    makeSwitchRow({
      id: "cp-reconcile",
      label: t("reconcileOnSearch"),
      hint: t("reconcileOnSearchHint"),
      checked: d.checkpoint.memory_reconcile_on_search,
      disabled: state.saving,
      onToggle: (next) => updateField(() => { d.checkpoint.memory_reconcile_on_search = next }),
    }),
    makeNumberRow({
      id: "cp-score-floor",
      fieldKey: "checkpoint.memory_search_score_floor",
      label: t("scoreFloor"),
      hint: t("scoreFloorHint"),
      min: 0,
      max: 1,
      step: 0.01,
      hasError: Boolean(errors["checkpoint.memory_search_score_floor"]),
      disabled: state.saving,
      onInput: (raw) => updateField(() => { state.rawInputs["checkpoint.memory_search_score_floor"] = raw }, false),
    }),
    makeSwitchRow({
      id: "mem-cc-index",
      label: t("ccIndex"),
      hint: t("ccIndexHint"),
      checked: d.memory.cc_index,
      disabled: state.saving,
      onToggle: (next) => updateField(() => { d.memory.cc_index = next }),
    }),
    makeSwitchRow({
      id: "mem-disable-write",
      label: t("disableWrite"),
      hint: t("disableWriteHint"),
      checked: d.memory.disable_write,
      disabled: state.saving,
      onToggle: (next) => updateField(() => { d.memory.disable_write = next }),
    }),
  )

  root.append(
    header,
    writesPausedNotice,
    statusGroup,
    acpGroup,
    adGroup,
    safetyGroup,
    el("p", { class: "footer-note" }, t("footerNote")),
  )

  if (activeId && activeTag !== "INPUT") {
    const target = document.getElementById(activeId)
    if (target instanceof HTMLElement) target.focus()
  }
}

function updateHeaderAndErrorsOnly(): void {
  const errors = getValidationErrors()
  const hasInvalid = Object.keys(errors).length > 0
  const dirty = isDirty()

  const statusEl = document.querySelector(".status-pill")
  if (statusEl) {
    let cls = "status-pill"
    let txt = ""
    if (hasInvalid) {
      cls += " is-error"
      txt = t("invalid")
    } else if (dirty) {
      cls += " is-dirty"
      txt = t("unsaved")
    }
    statusEl.className = cls
    statusEl.textContent = txt
  }

  const saveBtn = document.querySelector(".actions .btn.is-primary") as HTMLButtonElement | null
  if (saveBtn) {
    saveBtn.disabled = state.saving || !dirty || hasInvalid
  }

  const inputMap: Record<string, string> = {
    "acp-min-steps": "auto_checkpoint.min_steps",
    "acp-min-tools": "auto_checkpoint.min_tool_calls",
    "acp-cooldown": "auto_checkpoint.cooldown_minutes",
    "acp-force-steps": "auto_checkpoint.force_steps",
    "ad-interval": "auto_dream.interval_hours",
    "ad-min-sessions": "auto_dream.min_sessions",
    "cp-score-floor": "checkpoint.memory_search_score_floor",
  }
  for (const [id, key] of Object.entries(inputMap)) {
    const input = document.getElementById(id)
    if (input) {
      input.setAttribute("aria-invalid", errors[key] ? "true" : "false")
    }
  }
}

function applySnapshot(payload: SnapshotPayload, keepStatus = false): void {
  state.snapshot = payload
  state.draft = cloneConfig(payload.config)
  state.rawInputs = syncRawInputsFromConfig(state.draft)
  state.loadError = ""
  if (!keepStatus) {
    state.statusKind = "neutral"
    state.statusMsg = ""
  }
  render()
}

function extractSnapshot(result: { structuredContent?: unknown; content?: Array<{ type: string; text?: string }> }): SnapshotPayload | null {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent as SnapshotPayload
  }
  const text = result.content?.[0]?.text
  if (typeof text === "string" && text.trim().startsWith("{")) {
    try {
      return JSON.parse(text) as SnapshotPayload
    } catch {
      return null
    }
  }
  return null
}

async function handleSave(): Promise<void> {
  if (state.saving || !state.draft) return
  const errors = getValidationErrors()
  if (Object.keys(errors).length > 0) return

  state.saving = true
  render()
  try {
    const res = await app.callServerTool({
      name: "mimo_settings_save",
      arguments: { config: buildConfigForSave() },
    })
    const payload = extractSnapshot(res)
    if (payload && payload.ok !== false && payload.config) {
      state.statusKind = "success"
      state.statusMsg = t("saved")
      applySnapshot(payload, true)
    } else {
      state.statusKind = "error"
      state.statusMsg = `${t("saveFailed")}${payload?.error ?? "unknown error"}`
      render()
    }
  } catch (err) {
    state.statusKind = "error"
    state.statusMsg = `${t("saveFailed")}${err instanceof Error ? err.message : String(err)}`
    render()
  } finally {
    state.saving = false
    render()
  }
}

async function handleReconcile(): Promise<void> {
  if (state.reconciling) return
  state.reconciling = true
  render()
  try {
    const res = await app.callServerTool({
      name: "mimo_settings_reconcile",
      arguments: {},
    })
    const payload = extractSnapshot(res)
    if (payload && payload.config) {
      const r = payload.reconcileResult
      state.statusKind = "success"
      state.statusMsg = r
        ? `${t("reconcileDone")} (+${r.indexed} / -${r.pruned})`
        : t("reconcileDone")
      applySnapshot(payload, true)
    }
  } catch (err) {
    state.statusKind = "error"
    state.statusMsg = err instanceof Error ? err.message : String(err)
  } finally {
    state.reconciling = false
    render()
  }
}

async function handleRefresh(): Promise<void> {
  try {
    const res = await app.callServerTool({
      name: "mimo_settings_get",
      arguments: {},
    })
    const payload = extractSnapshot(res)
    if (payload && payload.config) {
      applySnapshot(payload, false)
    }
  } catch (err) {
    state.statusKind = "error"
    state.statusMsg = err instanceof Error ? err.message : String(err)
    render()
  }
}

function applyHostContext(ctx: { theme?: "light" | "dark"; styles?: { variables?: Record<string, string | undefined> }; locale?: string } | undefined): void {
  if (!ctx) return
  if (ctx.theme) applyDocumentTheme(ctx.theme)
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  if (ctx.locale) {
    const nextLang: Lang = ctx.locale.toLowerCase().startsWith("en") ? "en" : "zh"
    if (nextLang !== state.lang) {
      state.lang = nextLang
      if (state.snapshot) render()
    }
  }
}

app.ontoolresult = (result) => {
  const payload = extractSnapshot(result as { structuredContent?: unknown; content?: Array<{ type: string; text?: string }> })
  if (payload && payload.config) {
    applySnapshot(payload, false)
  }
}

app.onhostcontextchanged = (ctx) => {
  applyHostContext(ctx)
}

async function main(): Promise<void> {
  try {
    await app.connect()
    applyHostContext(app.getHostContext())
    if (!state.snapshot) {
      await handleRefresh()
    }
  } catch (err) {
    state.loadError = err instanceof Error ? err.message : String(err)
    render()
  }
}

void main()
