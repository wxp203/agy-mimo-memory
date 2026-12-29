# agy-mimo-memory

[English](./README.md) | **简体中文**

专为 **Google Antigravity** 打造的持久化多级记忆插件，复刻自 [XiaomiMiMo/MiMo-Code](https://github.com/XiaomiMiMo/MiMo-Code) 的记忆架构。

- **零外部依赖** — 直接运行于 Node.js 22.6+（基于内置 `node:sqlite` FTS5 与原生 TypeScript 执行，无需安装 `node_modules`）。
- **核心算法直接复用 MiMo-Code 源码** — 完整保留中文 CJK 单字隔离与片段还原、OR-join FTS5 BM25 检索与相对分数阈值过滤（`0.15`）、写入路径守卫、写开关门控以及 11 节 `checkpoint.md` 模板。
- **深度融合 Antigravity 原生能力** — Stdio MCP Server（`mimo_memory` + 基于原生 `transcript.jsonl` 的 `mimo_history`）、前缀缓存友好的静态 `rules/AGENTS.md`、`SessionStart` / `PreToolUse` / `Stop` 生命周期钩子实现全自动后台记忆沉淀、`checkpoint-writer` 与 `memory-dreamer` 子代理，以及 `checkpoint` / `dream` / `distill` / `memory-search` 技能。

## 环境要求

- **Node.js >= 22.6**（需支持内置 `node:sqlite` 与原生 TypeScript 运行；已在 Node.js 26 验证通过）
- **Google Antigravity**

## 安装方式

直接克隆到 Antigravity 的全局插件目录即可：

```bash
# macOS / Linux
git clone https://github.com/wxp203/agy-mimo-memory.git ~/.gemini/config/plugins/agy-mimo-memory

# Windows (PowerShell)
git clone https://github.com/wxp203/agy-mimo-memory.git "$env:USERPROFILE\.gemini\config\plugins\agy-mimo-memory"
```

Antigravity 会在下一轮对话自动发现并加载插件（如桌面端插件列表尚未刷新，刷新界面或重启应用即可显示）。

## 架构概览

| 层级 | 实现说明 |
| :--- | :--- |
| **多级记忆树** | `<PLUGIN_DATA>/memory/`，包含 `global/MEMORY.md`（全局偏好）、`projects/<pid>/MEMORY.md`（项目记忆）、`sessions/<sid>/checkpoint.md`（会话检查点）、`sessions/<sid>/notes.md`（会话草稿）、`sessions/<sid>/tasks/<tid>/progress.md`（任务进度），并支持可选索引 Claude Code 记忆（`~/.claude/projects/<slug>/memory/*.md`）。 |
| **FTS5 BM25 检索** | 直接移植 MiMo-Code 的 `search-text.ts`、`fts-query.ts`、`reconcile.ts`、`paths.ts` 与 CJK 单字 FTS5 触发器，基于 `node:sqlite` 实现懒增量对账与中文友好检索。 |
| **原始轨迹回溯（`mimo_history`）** | 利用 Antigravity 原生 `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl` 进行按文件指纹懒索引，提供 `search` / `around` / `get`（UTF-16 安全分页）三个操作，用于找回被摘要略去的精确命令、连接串或原话。 |
| **前缀缓存友好的路径注入** | 静态 [rules/AGENTS.md](./rules/AGENTS.md) 保持跨项目字节一致以最大化 Prompt Prefix Cache 命中率；由 `SessionStart` 钩子自动初始化目录并通过 `injectSteps` 注入真实 `<memoryRoot>` / `<project_id>` / `<session_id>` 与已有的 `MEMORY.md` / `checkpoint.md`。 |
| **全自动后台沉淀（`Stop` 钩子）** | 每轮结束时自动检测会话轨迹增量与活跃会话周期（`src/hooks/stop.ts` + `src/core/auto-precipitate.ts`），配合水位线与冷却时间（`auto-state.json`）防止重复触发。默认采用 `"silent"` 静默模式：通过脱离前台的后台 Node 进程（`src/hooks/bg-worker.ts` + `src/core/silent-precipitate.ts`）无感完成检查点更新、规则提取、笔记归档与 FTS5 对账，**完全不打断对话界面**；也可按需设为 `"agent"` 模式由 `self` 子代理（`Model="flash"`）做深度语义提炼。 |
| **写入路径守卫** | 通过 `PreToolUse` 钩子运行 `assertMemoryWriteAllowed`，拦截非法 scope 写入、受保护的 `tasks/` 目录写入以及 `memory.disable_write: true` 时的写入操作。 |
| **工作流与子代理** | 内置 `checkpoint-writer` 与 `memory-dreamer` 子代理，以及 `checkpoint`（生成/更新 11 节检查点）、`dream`（跨会话记忆整合与裁剪）、`distill`（重复工作流提炼打包）、`memory-search`（只读 SQL 深度分析）四个技能。 |

## 可选配置

在 `<PLUGIN_DATA>/config.json` 中可按需配置（默认全不配置即可正常工作）：

```json
{
  "memory": {
    "disable_write": false,
    "cc_index": false
  },
  "checkpoint": {
    "memory_reconcile_on_search": true,
    "memory_search_score_floor": 0.15
  },
  "auto_checkpoint": {
    "enabled": true,
    "mode": "silent",
    "min_steps": 8,
    "min_tool_calls": 3,
    "cooldown_minutes": 5,
    "force_steps": 25,
    "model": "flash"
  },
  "auto_dream": {
    "enabled": true,
    "mode": "silent",
    "interval_hours": 24,
    "min_sessions": 3,
    "model": "flash"
  }
}
```

- `memory.disable_write`：设为 `true` 时禁止一切记忆写入（不影响读取和检索）。
- `memory.cc_index`：设为 `true` 时同时索引本机 `~/.claude/projects/*/memory/*.md`（`scope="cc"`，只读）。
- `checkpoint.memory_reconcile_on_search`：检索前是否自动对账磁盘 Markdown 文件（默认 `true`）。
- `checkpoint.memory_search_score_floor`：BM25 相对分数下限，用于过滤低相关常见词噪声（默认 `0.15`，`0` 为关闭）。
- `auto_checkpoint`：自动检查点配置（默认开启：`mode="silent"` 静默后台进程无感沉淀，可选 `"agent"`；`min_steps=8`、`min_tool_calls=3`、`cooldown_minutes=5`、`force_steps=25`、`model="flash"`）。
- `auto_dream`：自动跨会话整合配置（默认开启：`mode="silent"`，可选 `"agent"`；`interval_hours=24`、`min_sessions=3`、`model="flash"`）。

## 运行测试

```bash
node tests/e2e.test.mjs
```

## 开源协议

基于 [MIT License](./LICENSE) 开源。核心记忆检索、路径守卫、对账逻辑与提示词设计移植并改编自 [XiaomiMiMo/MiMo-Code](https://github.com/XiaomiMiMo/MiMo-Code)。
