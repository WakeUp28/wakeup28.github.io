# 企业 AI 平台二开选型评估（C1–C9）
## 七仓源码级复核 · 2026-12-28

> 评估对象：`D:\ai` 下已建 codegraph 索引的 7 个仓库 —— adk-python、agentscope、agno、bisheng、deepagents、openagent、Yuxi
> 方法：codegraph 符号级探查 + 依赖清单/许可证核查 + docker-compose 拓扑比对；全部结论可回溯到 `文件:行号`
> 口径变化：本轮新增 C7（许可与合规）、C8（Python 栈）、C9（**允许在原仓库改造，不因 Docker 一票否决**）。因此上一轮"见 Docker 即淘汰"的结论作废，改为按"架构合理性 + 二开成本"打分。

---

## 0. 结论（一页版）

**选择 Agno（Apache-2.0）作为二开底座。**

理由只有三条，但每条都是别人补不上的：

1. **C1 的 MCP 出口是原生能力，不是外挂。** `agno/os/mcp.py` 用 FastMCP 直接挂在 AgentOS 上，自带 OAuth、服务账号 scope、工具级权限，以及 `cancel_run` / `continue_run` / `get_session_runs` 三个生命周期工具（`os/mcp.py:3595`、`os/app.py:1138`）；`os/mcp_tasks.py` 还实现了 MCP 官方 tasks 扩展（调用即得 `task_id` → `tasks/get` 读取 → `tasks/cancel` 取消）。其余 6 个仓库里，**ADK 与 Bisheng 有完整 MCP 出口**（ADK 是"单 Agent → 一个 MCP 工具"，Bisheng 是 19 工具 + OBO 代办鉴权）；**Yuxi 有一个只覆盖知识库的 MCP Server**（`knowledge/mcp/server.py:9-10` 用 `mcp.server.lowlevel.Server` + StreamableHTTP，5 个只读工具，无 agent/session 能力）；Agentscope / deepagents / openagent 没有。
2. **C4 的四层评测是唯一"全须全尾"的。** `eval/search.py:261 SearchEval`（检索层）、`eval/accuracy.py:156 AccuracyEval`（答案层）、`eval/reliability.py:80 ReliabilityEval`（Agent 轨迹/工具调用层）、`eval/performance.py:194 PerformanceEval`（系统层），外加 `eval/suite.py:106 Suite` 做统一编排，并且已经暴露成 REST（`os/routers/evals/evals.py:699`）。ADK 有轨迹层但没有检索层；Agentscope、Bisheng 没有评测模块；**Yuxi 有检索层与答案层共 2 层**（`knowledge/evaluation/metrics.py:54 AnswerMetrics.judge_correctness`），缺轨迹层与系统层；openagent 只有评测集 CRUD、无评分引擎。
   > 但 agno 的四层是"框架级完备、运营级不完备"：**没有 pass^k 多次运行聚合、没有多轮用户模拟器、没有评测集自动生成**。这三块 ADK 与 Yuxi 有现成实现，一期需补 3.5–5 人周（见第 7 节 P3）。
3. **C6 是零改造成本。** AgentOS 就是一个 FastAPI 应用（`os/app.py:4079 serve()` 内部 `import uvicorn`），存储可落 SQLite/PostgreSQL，事件流有 `in_memory` 实现（`os/event_streams/in_memory.py`），Redis 只是可选后端。**没有任何一条强制 Docker 的路径**。而 Bisheng / Yuxi / openagent 三个"开箱即用平台"必须先干掉 Redis + Milvus/Weaviate/OpenFGA，才能谈进程化。

**必须接受的四个代价（已在第 5、7 节给出解法与工作量）：**

| 缺口 | 影响 | 补法 | 工作量 |
|---|---|---|---|
| 无对外调用 CLI（`agno` 命令只是运维脚手架 `agnoctl`：up/down/status/create/tokens） | C1 的 CLI 形态缺失 | 基于 `agno.client.os` 写 Typer CLI | 1.5–2 人周 |
| 无内置管理前端（控制台 UI 托管在 `os.agno.com`，源码里没有 `package.json`） | 内网无法用官方控制台 | 自研 Vue/React 控制台 or 纯 CLI 运维 | 6–10 人周（可选） |
| 无国内 IM 通道（只有 Slack/Teams/Telegram/WhatsApp/GitHub A2A/AG-UI） | 钉钉/飞书/企微接入 | 移植 Agentscope 的 channel 适配器 | 2–3 人周 |
| 取消管理器**只有 InMemory 与 Redis 两个实现**（`run/cancellation_management/`，无 FileBased、无 durable 版） | 无 Redis + 多 worker 时，取消信号无法跨进程传递，**取消会静默失效** | 自研 PG 版 `BaseRunCancellationManager` | 0.5 人周 |

> 关键法律红利：**Agno、Agentscope、ADK、Bisheng 全部 Apache-2.0**。这意味着可以把 Agentscope 的 KB 管理服务/通道适配、ADK 的 rubric 轨迹评测**直接移植进 Agno 的 fork**，只保留版权声明即可，不存在许可冲突。这是本方案最省力的一条捷径。

---

## 1. 评分口径

权重按"缺了它平台就不成立"的程度分配，总计 100：

| 编号 | 需求 | 权重 | 判定要点 |
|---|---|---|---|
| C1 | CLI + MCP 双形态对外 | 12 | 是否有 MCP **Server** 出口；是否有脚本化调用 CLI（非运维 CLI） |
| C2 | 主 Agent 派发/等待/读取/取消子任务 | 12 | 子任务句柄、取消语义、断点续跑、HITL |
| C3 | 内置 RAG + 可外接第三方 RAG | 13 | 解析/切分/向量库/重排 + **外部 RAG 适配点** |
| C4 | 检索/答案/轨迹/系统四层评测 | 13 | 四层是否都在仓内，是否可 API 化 |
| C5 | MCP 接入 + Skill/Plugin | 8 | MCP client、Skill 装载、插件点 |
| C6 | Windows 单机全进程，不依赖容器 | 15 | 强制外部服务数量、是否有 in-process 替代 |
| C7 | 企业许可与合规 | 10 | 主许可证、AGPL/GPL 传染、遥测外联、云依赖 |
| C8 | Python 技术栈 | 5 | 主语言纯度 |
| C9 | 二开友好度 | 12 | 模块边界、扩展点、代码体量与风格 |

单条 0–5 分：5=原生完备，4=原生可用小改，3=需中等开发，2=需大量开发，1=几乎缺失，0=不可行。

---

## 2. 总评分

| 仓库 | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 | C9 | **加权分** | 判定 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **agno** | 4 | 5 | 5 | 5 | 4 | 5 | 4 | 5 | 5 | **94.0** | ✅ 选它 |
| adk-python | 5 | 5 | 2 | 4 | 3 | 4 | 5 | 5 | 4 | **81.0** | 🟡 评测参照实现 |
| agentscope | 2 | 5 | 5 | 1 | 5 | 4 | 5 | 5 | 4 | **77.0** | 🟡 能力移植来源 |
| deepagents | 3 | 5 | 1 | 2 | 5 | 5 | 5 | 5 | 4 | **74.6** | 🟡 编码 harness，非平台 |
| bisheng | 4 | 4 | 5 | 2 | 4 | 1 | 3 | 4 | 2 | **61.6** | ❌ 改造成本过高 |
| Yuxi | 3 | 4 | 5 | 2 | 4 | 1 | 2 | 4 | 2 | **57.2** | ❌ 基础设施耦合太深 |
| openagent | 1 | 3 | 3 | 3 | 3 | 1 | 4 | 4 | 3 | **52.2** | ❌ 无 MCP 出口 |

分档：≥85 可直接立项；70–85 可做组件来源，不做底座；<65 不建议。

> **评分修订（2026-12-29 源码复核）**：Yuxi 的 C1 由 2 改为 3（纠错：它**有** MCP Server，只是仅覆盖知识库 5 个只读工具），总分 54.8 → 57.2。C4 该行原本记 2 分没错，但其下表把 Yuxi「答案层」标成 ❌ 是错的，已修正。修订后名次与结论不变。

---

## 3. C1–C9 逐项证据

### C1 对外接口（CLI + MCP）

| 仓库 | MCP Server 出口 | 调用型 CLI | 得分 |
|---|---|---|---|
| **agno** | ✅ `os/mcp.py` FastMCP，`/mcp` Streamable HTTP，8 个内置工具含 `cancel_run`/`continue_run`/`get_session_runs`；`os/mcp_auth*.py` 三层鉴权；`MCPConfig` 见 `os/config.py:44` | ❌ `agno` = `agnoctl.main:app`，命令只有 connect/disconnect/create/status/tokens/up/down/restart | 4 |
| adk | ✅ `tools/mcp_tool/_agent_to_mcp.py:287 to_mcp_server()`，返回 FastMCP，支持 stdio 与 streamable-http（1 个工具包住整个 agent） | ✅ `adk run / web / eval / api_server / deploy`（`pyproject.toml:435 scripts.adk`） | 5 |
| agentscope | ❌ 全仓无 `FastMCP` / `mcp.server`，`mcp/` 只有 `_mcp_client.py`、`_stateful_http.py`（纯客户端） | 🟡 有 `console/`、`tui/` 交互终端 + FastAPI，不是可脚本化调用 CLI | 2 |
| deepagents | 🟡 `libs/code` 有 `mcp_proxy.py` 与本地 server，但定位是给 IDE/ACP 用 | ✅ `dcode` / `deepagents-code` | 3 |
| bisheng | ✅ `bisheng/open_mcp/`：`server.py`、`auth.py`、`registry.py`、`tools/{apps,file,identity,knowledge}.py` —— 这是真 MCP Server | 🟡 CLI 面向托管应用提交/运行时管理 | 4 |
| Yuxi | 🟡 **有真 MCP Server**：`knowledge/mcp/server.py:9-10` `mcp.server.lowlevel.Server` + `StreamableHTTPSessionManager`，`:44 class KnowledgeMCP`，挂 `/api/mcp`；但**仅 5 个知识库只读工具**（list_kbs/query_kb/search_file/find_kb_document/open_kb_document），无 agent/session/任务能力；`modules/extensions/mcp/` 那部分是客户端与网关 | ❌ Node CLI（`packages/yuxi-cli`，645 行 TS，仅 HTTP 壳） | 3 |
| openagent | ❌ 全仓 MCP 仅出现在 `skills/catalog/migrate-to-codex/` 迁移脚本里 | ❌ Flask REST only | 1 |

> 勘误：初版把 Yuxi 判为"无 MCP Server"是错的。准确说法是"**有一个知识库级的 MCP Server，但没有把平台 Agent 能力 MCP 化**"。这一差别让它达不到 C1 的"平台能力以 MCP 对外"，但也不该记 2 分。
> 另注：deepagents 的 `mcp_proxy.py` 与本地 `FastMCP` 实例是"把外部 MCP 聚合成内部工具路由"，不是对外出口；它对外暴露自身走的是 **ACP**（`--acp`，stdio）。

### C2 多智能体协作

- **agno（5）**：`Team` + `Workflow` 双编排；取消语义最完整 —— `run/cancel.py:69 cancel_run()` 被 27 处调用，覆盖 agent/team/workflow 三层；`run/cancellation_management/` **只有 `InMemory` 与 `Redis` 两个实现**（复核更正：无 `FileBased` 文件）；`workflow.py:6671 continue_run()` 支持暂停-确认-续跑；`cancel-before-start` 有专门测试。**异步句柄**：`os/manager/background_runs.py:651-656` 把 `start/check/stop_background_run` 注册成模型可调工具，`os/mcp_tasks.py` 再把 run 包装成 MCP task（`tasks/get` / `tasks/cancel`）。
- **agentscope（5）**：`TeamPipeline` + `app/_tool/_team_{create,say,delete}.py` + `_manager/_cancel_dispatcher.py`（`:39 class CancelDispatcher`，含 `_session_cancel_loop`:141 / `_task_cancel_loop`:205 / `_interrupt_loop`:236 三条通道）+ `_manager/_background_task_manager.py` + `_service/_projectors/_subagent_hitl.py` + `middleware/_team_member_middleware.py`；子 Agent 派发与**任务级**取消是一等公民，还支持运行中纠偏（interrupt）。
- **adk（5）**：`sub_agents` / `transfer_to_agent` + Task API + A2A 取消（`a2a/executor/utils.py:83 cancel()`，带 abort_signal + 幂等终态事件）。
- **deepagents（5）**：`middleware/subagents.py` + `middleware/async_subagents.py`，异步派发与取消是它最强的部分，`test_async_subagents.py` 覆盖线程/进程两种 backend。
- bisheng（4）：主 Agent + 两类硬编码子 Agent（deepagents `task` 工具，**同步阻塞**），子 Agent 事件以 `subgraphs=True` 冒泡父流并标 `step_type="subagent"`（`linsight/domain/task_exec.py:1415-1427`）；取消只有**运行级**（`_run_until_terminated`），无法单独叫停某个子 Agent。
- Yuxi（4）：**协作语义最贴近需求原文** —— `extensions/plugins/cooperation/tools.py` 暴露 `create_session`:18（派发→返回 `thread_id`+`input_id`）、`send_message`:43（steer/follow_up）、`cancel_turn`:55（精确取消某轮且保留副作用）、`wait`:85（LangGraph `interrupt()` 挂起，timeout 1–1800s）、`list_sessions`/`list_agents`；配持久化状态机（`agents/models/cooperation.py:32-37`）与深度/并发治理（`system/options.py:59,66`）。扣分点：这套只在自家 Web 会话内可用、**未 MCP 化**，取消信号依赖 Redis。
- openagent（3）：LangGraph 工作流为主，多智能体属编排层拼装。

### C3 RAG

| 仓库 | 内置能力 | 外接第三方 | 得分 |
|---|---|---|---|
| **agno** | `knowledge/` 完整栈：reader 22 种（pdf/docx/xlsx/pptx/csv/md/web/arxiv/youtube/s3/gcs/sharepoint…）、chunker 9 种（含 `agentic`、`semantic`、`code`、`row`、`page`）、embedder 19 种、reranker 6 种（含 MMR、recency）；**vectordb 21 个后端**（复核更正：`agno/vectordb/` 实测 21 个目录，含 pgvector / qdrant / lancedb / lightrag）。⚠️ **中文切分有硬伤**：`knowledge/chunking/recursive.py:40` 分隔符只有 `["\n", "."]`，中文句末是 。！？； → 长文档会退化成按换行切，**必须自研中文分隔符**（0.5 人周） | ✅ `knowledge/protocol.py KnowledgeProtocol` —— 任意外部 RAG 服务包一层即可（**可照抄的样板**：Yuxi `implementations/dify.py` 的只读 + 降级重试写法） | 5 |
| agentscope | `rag/_parser`（pdf/excel/image/ppt/text/word）、`_chunker`（approx_token / recursive_token / markdown_header）、`_vdb`（**milvus_lite 嵌入式** / qdrant / elasticsearch / mongodb / zvec）；`app/rag/` 还有 index_worker、knowledge_base_manager、blob_store(local/s3) | 🟡 `KnowledgeBase` 有 insert/search 钩子（`supports_prepared_writes`） | 5 |
| bisheng | 最"重"的 RAG：ES + Milvus + MinerU + 多种 parser + 图谱 | ✅ 知识库统一层（`knowledge_unification/test_mock_upstreams_contract`） | 5 |
| Yuxi | Milvus + Neo4j 图谱 + **七仓中唯一的 KB 级可见性 ACL**（`modules/knowledge/services/access.py visible_knowledge_bases(uid, selection)`，与调用方选择求交集；复核更正路径） | 🟡 无通用 HTTP 适配基类 | 5 |
| adk | **只有 `tools/retrieval` 适配器与 Vertex AI RAG Engine 绑定，仓内无向量库、无切分器** | 🟡 靠 GCP | 2 |
| deepagents | **无 `knowledge/`、无 vectordb、无 parser**，只有 `backends/` 文件系统与 context_hub | ❌ | 1 |
| openagent | Flask + Weaviate + retrieval_service | 🟡 | 3 |

### C4 全系统评测（分层）

| 层 | agno | adk | Yuxi | openagent | agentscope / bisheng / deepagents |
|---|---|---|---|---|---|
| 检索层 | ✅ `eval/search.py:261 SearchEval`（SearchCase / SearchCaseResult / 并发 run_one） | ❌ | ✅ `modules/knowledge/evaluation/{evaluator,metrics,benchmark_generation}.py` | 🟡 `retrieval_service` + `evaluation_service` | ❌ |
| 答案层 | ✅ `AccuracyEval`（LLM judge + `AccuracyAgentResponse` 结构化打分） | ✅ `final_response_match_v1/v2`、`rubric_based_final_response_quality_v1`、`hallucinations_v1`、`safety_evaluator` | ✅ `AnswerMetrics.judge_correctness`（`knowledge/evaluation/metrics.py:54-58`，中文 LLM-as-judge prompt） | 🟡 `evaluation_case` 只有 query/answer 两列 | ❌ |
| 轨迹层 | ✅ `ReliabilityEval`（工具调用 diff：failed/missing/additional/argument_checks，且能递归聚合 team member 的执行证据 `_collect_member_evidence`） | ✅ `trajectory_evaluator.py` + `multi_turn_trajectory_quality_evaluator.py` + `rubric_based_multi_turn_trajectory_evaluator.py` + `_tool_parameter_match_evaluator.py` | ❌ | ❌ | ❌ |
| 系统层 | ✅ `PerformanceEval`（warm-up、tracemalloc 基线、p50/p95/avg/std、内存增长追踪） | 🟡 `_efficiency_evaluators.py` | ❌ | ❌ | ❌ |
| 编排/门禁 | ✅ `eval/suite.py Suite` + `Case`（judge_mode BINARY/阈值、scorer、expected_tool_calls、setup/teardown）+ REST `/eval-runs`、`/eval-suites/{id}/runs` | ✅ `LocalEvalService` + `adk eval` CLI + GCS 结果存储 | ❌ | ❌ | deepagents 的 `libs/evals` **依赖 LangSmith / Harbor 外部服务**，内网不可用 |

**结论：C4 只有 agno 四层齐全且已 API 化；adk 三层（缺检索）但质量最高；Yuxi 两层（检索 + 答案）；其余要么缺层要么依赖外网服务。**

> **但"四层齐"≠"可验收"**：agno 缺三样运营级能力，恰好 adk 与 Yuxi 都有现成实现——
> 1. **pass^k 多次运行聚合**：adk `_eval_case_result_multi_run_aggregator.py`（`has_pass_count_rules`:166、`cross_run_criteria`:185、`max_crashed_runs`:87、`load_aggregation_methods`:217）能表达"跑 5 次至少 4 次过"，并把"崩溃未评估"与"失败"分开计数；agno 只有单次 `pass_rate`。
> 2. **多轮用户模拟器**：adk `evaluation/simulation/`（`UserSimulator` @ `user_simulator.py:94`、`LlmBackedUserSimulator`、预置 personas、逐轮质量评测）。
> 3. **评测集自动生成**：Yuxi `knowledge/evaluation/benchmark_generation.py:38 iter_generated_benchmark_items()`（锚点 → 向量邻居/图谱 PPR → LLM 出题，带 worker 池与有序重排）；agno 的 `eval/_corpus.py:13 validate_corpus()` 只校验不生成。

### C5 扩展能力

- **agno（4）**：`tools/mcp/{mcp.py, tasks.py}` 客户端（stdio/SSE/HTTP）；`skills/{skill.py, agent_skills.py, loaders/local.py, validator.py}` 原生 Skill 装载；`os/interfaces/{a2a,agui,slack,telegram,msteams,whatsapp,github}` 七个接入面。Plugin 概念无（C5 允许）。
- **agentscope（5）**：`mcp/_mcp_client.py` + `app/hub/_mcp`（MCP Hub，可从 registry 浏览安装）+ `app/hub/_skill`（Skill Hub，`_claw_hub.py`）+ `skill/` + `middleware/` 中间件链 —— 企业侧"应用市场"体验最好。
- **deepagents（5）**：`middleware/{skills,permissions,tool_disclosure}.py`，`dcode` 的 `/mcp` `/plugin` 子命令，Skill 生态最像 Claude Code。
- **adk（3）**：`McpToolset` 强（146 处调用），`plugins/` 有 BasePlugin，但**无 Skill 概念**。
- bisheng（4）/ Yuxi（4）：工具与插件多，MCP 客户端成熟。
- openagent（3）：有 plugins 与 skills catalog，MCP 仅迁移脚本。

### C6 Windows 单机全进程

这是最能拉开差距的一条。判据：**去掉 Docker 后还剩几个必须常驻的外部服务？**

| 仓库 | 强制外部服务（docker-compose 实证） | 进程化代价 | 得分 |
|---|---|---|---|
| **agno** | **0**。FastAPI + uvicorn；`SqliteDb`/`PostgresDb` 直连；`event_streams/in_memory.py`；Redis 仅 `RedisRunCancellationManager`/`RedisEventStream` 可选 | 几乎为 0 | 5 |
| deepagents | 0（语言模型 API 除外）；有 `backends/_windows_process.py` 显式做 Windows 进程适配 | 低 | 5 |
| adk | 0 运行时依赖；但 `cli/deployers/{_docker_deployer,_cloud_run_deployer}.py` 是"部署"路径，可不用；默认面向 GCP 服务（session/artifact/memory 有 GCS 实现） | 低 | 4 |
| agentscope | 默认示例推荐 `RedisStorage` + `RedisMessageBus`，但 `storage/_sql` 有 Alembic 迁移（SQLite/PG 可跑）、`message_bus/_in_memory_message_bus.py` 存在；向量库可用 `milvus_lite` 嵌入式；`workspace_manager/_local_workspace_manager.py` 就是本地目录 | 中低：需切默认栈 + 验证 in-memory bus 的跨进程能力 | 4 |
| bisheng | **16 个服务**：mysql、openfga（+migrate）、redis、elasticsearch、etcd、minio、milvus、frontend、backend、backend_worker、runtime-manager、docker-socket-proxy、egress-proxy、app-proxy、code-runner-1/2、ft_server | 极高：Redis 无官方 Windows 构建、Milvus 强依赖 etcd+MinIO、`docker-socket-proxy` 与 code-runner 就是容器沙箱 | 1 |
| Yuxi | **14 个服务**：postgres、redis、minio、milvus(**依赖 etcd**)、neo4j、mineru-api、api、worker、frontend、abridge、sandbox-image/runner（挂 docker socket）、identity-init | 极高：沙箱就是容器、MinerU 是 AGPL 的 GPU 服务 | 1 |
| openagent | 7 个：postgres、redis、weaviate、nginx、llmops-api、llmops-ui、llmops-celery；**沙箱走百度 CFC 云函数**（`docs/sandbox.md`） | 极高：Weaviate 无官方 Windows 构建；云沙箱直接违反内网要求 | 1 |

> 补充一个所有人都会踩的坑：**Windows 上没有官方 Redis**（7.4+ 为 RSALv2/SSPLv1，且无官方 Windows 构建）。任何需要 Redis 的设计在 C6 下都必须换掉。Agno 的 `event_streams/redis.py`、`job_queue` 都有 in-process 替代，这是它 C6 拿满分的关键。
>
> 若某个移植来的组件确实依赖 Redis 协议，替代顺序：① **Garnet**（微软，MIT，RESP 兼容，Windows 原生，需 .NET 8）→ 客户端零改动；② **Memurai**（商业许可，Windows 服务）；③ 改写成 PG 队列（`FOR UPDATE SKIP LOCKED`）。同理 S3 兼容需求用 **SeaweedFS**（Apache-2.0，`weed.exe`）替代 MinIO（AGPL），可让现有 `minio` SDK（Apache-2.0）零改动继续用。
>
> **C9 口径补正**：Yuxi 与 bisheng 的容器耦合**不是同一类问题**。Yuxi 的容器只承担"装中间件 + 跑沙盒"，是部署层，改造面可枚举（POSIX 专有调用 7 文件 / 17 处、硬编码 compose 地址 2 处、5 个中间件可替换、沙盒 provider 已有 `Protocol` 契约）；bisheng 的 `src/runtime-manager/` 则是 **159 文件 / 4.2 万行的容器编排器**（`docker_backend.py`、`container_runner.py`、`oci_assembler.py`、完整 K8s 客户端）+ `code-runner` + `docker-socket-proxy`，容器就是它的执行引擎，关掉 `app_runtime` 等于失去应用工厂。所以对 Yuxi 是"改造成本约 2.5–3 人月"的问题，对 bisheng 是"换运行时模型"的问题——这是两条不同性质的红线，而非一律以 Docker 一票否决。

### C7 许可与合规

| 仓库 | 主许可证 | 传染性依赖 / 合规雷 | 遥测 / 云外联 | 得分 |
|---|---|---|---|---|
| **agno** | Apache-2.0 | vectordb 后端为可选 extra（`pymilvus` Apache-2.0）；无 AGPL 强依赖 | ⚠️ **两个默认外发开关，都必须关**：① `AgentOS(telemetry=True)`（`os/app.py:572`，`os/app.py:200-213 agent_os_telemetry_lifespan`）向 `https://os-api.agno.com` 上报，`Agent.telemetry` 默认也为 `True`（`agent/agent.py:405-407`）；② **`os/manager/config.py:142 access_docs=True` 默认接入 `https://docs.agno.com/mcp`**（Super Agent 一启用就会连外网）。另有 `serve()` 打印 `https://os.agno.com/` 控制台地址 | 4 |
| adk | Apache-2.0 | 无 AGPL 强依赖 | ⚠️ 默认 GCP 生态（Vertex/Cloud Run/GCS），需全部替换 | 5 |
| agentscope | Apache-2.0 | `pymilvus` 仅作为 vdb 之一 | ✅ 无强制外联；但 `hub/_skill/_claw_hub.py`、`hub/_mcp/_github_hub.py` 默认连公网 registry，需断 | 5 |
| deepagents | MIT | 无 AGPL | ⚠️ LangSmith 追踪与 `libs/evals` 的 Harbor 适配器依赖 LangChain 云服务 | 5 |
| bisheng | Apache-2.0（© DataElement） | ⚠️ `pymupdf==1.27.2.3`（**AGPL-3.0**，`pyproject.toml:63`）；镜像走 `cr.dataelem.com`；MinerU 集成。**精确污染面（移植前必查）**：`knowledge/rag/` 下 6 个文件 `import fitz` —— `loader/{mineru_v4,minicpm_ocr,paddle_ocr,etl4lm}.py`、`loader/utils/md_from_pdf.py`、`transformer/thumbnail.py`；**而 `loader/ofd.py`、`loader/{pdf,word,ppt,excel,html,hierarchical}.py` 与其余 10 个 transformer（simhash / content_safety / hierarchical_splitter / splitter / preview_cache …）是干净的，可安全移植** | 镜像源为厂商私有 registry | 3 |
| Yuxi | MIT | ⚠️ 三个传染源叠一起（**注：`minio` Python SDK 本身是 Apache-2.0，AGPL 来自部署的 MinIO 服务端本体**；`pymilvus` 也是 Apache-2.0）：① MinIO 服务端 AGPL-3.0；② Neo4j Community 5.x GPLv3；③ MinerU AGPL-3.0。另有 Redis 7.4（RSALv2/SSPLv1） | 无遥测/无回传；但默认栈要求 `SILICONFLOW_API_KEY`，Langfuse 默认指向 `cloud.langfuse.com` | 2 |
| openagent | MIT（© Haohao） | 依赖百度智能云 CFC 云沙箱 | ⚠️ 数据出网 | 4 |

> 合规结论：**只用 Apache-2.0 / MIT 主干 + 规避 AGPL**。需要在上线前显式关闭的外联开关共三个：**Agno 的 `telemetry`、`access_docs`，与 Agentscope hub 的 GitHub/ClawHub registry**；全部源码可定位、可关，属可控项。
> Yuxi 的三个 copyleft 依赖**并非不可控，而是需要替换工作量**：MinIO→SeaweedFS（Apache-2.0）、Redis→Garnet（MIT）或 PG 队列、Neo4j→直接关（图谱为可选能力）。判断标准是**分发形态**：纯自用（不对外交付）时 GPL/RSAL/SSPL 基本可用，AGPL（MinIO）因 §13 覆盖"通过网络使用服务的人"风险最高；一旦把平台交付给客户私有化部署，GPL/AGPL 全部触发源码义务，必须替换。

### C8 Python 技术栈

agno / adk / agentscope / deepagents / Yuxi / openagent 均为 Python 主干（Yuxi、openagent 另有 Vue 前端）；bisheng 为 Python + React 且含大量非 Python 运行时组件（`ft_server` 微调服务等）。5 / 5 / 5 / 5 / 4 / 4 / 4。

### C9 二开友好度（本轮新增，权重高）

| 仓库 | 结构 | 扩展点 | 体量/风格风险 | 得分 |
|---|---|---|---|---|
| **agno** | `libs/agno/agno/{agent,team,workflow,os,knowledge,eval,tools,skills,db,vectordb,run,media,metrics}`，一个包边界清晰；`os/routers/*` 19 个路由、`os/interfaces/*` 7 个接入面、`os/authz/*` 完整 FGA | 新增能力=新增 router / interface / vectordb 后端，不动内核 | 单文件偏大（`workflow.py` 7000+ 行、`os/app.py` 4100+ 行），需靠 codegraph 导航 | 5 |
| agentscope | `src/agentscope/{agent,pipeline,rag,mcp,skill,app,...}`，`app/` 下 router/service/storage/hub/channel 四层分明，Pydantic 模型统一 | 移植成本最低：KB 服务、通道、权限策略都是独立目录 | `app/` 约 200 文件，认知负担中等 | 4 |
| adk | `src/google/adk/{agents,tools,evaluation,cli,a2a,plugins,flows,...}` | 评测器注册表 `metric_evaluator_registry.py` 可挂自定义 metric | Google 内部风格（2 空格缩进、大量 `from __future__`），维护面大 | 4 |
| deepagents | `libs/{deepagents,code,acp,evals,talon}` 五包 monorepo，middleware 组合式 | 加能力=加 middleware，最优雅 | 深度绑定 LangGraph/LangChain 版本（`langchain>=1.7.1,<2`） | 4 |
| openagent | `api/internal/{core,service,handler,model,schema}` 标准三层 | 常规 | Flask 单体 + Celery | 3 |
| bisheng | `src/backend/bisheng/{workflow,knowledge,linsight,selfcheck,tenant,user,mcp_manage,open_mcp,...}` + 独立 `bisheng_langchain` 包 + React 前端 | 定制点极多但耦合深 | 代码量最大，`tenant`/`user`/`iam` 交织，改动易破 | 2 |
| Yuxi | `backend/yuxi/modules/{agents,knowledge,extensions,...}`；512 个 py 文件 / 6.95 万行（`backend/yuxi`），强制分层 api→services→repositories→infrastructure，35KB `ARCHITECTURE.md` + ADR | 扩展点扎实：`KnowledgeBaseFactory.register`、沙盒 `provider.py` 的 `Protocol`、`YuxiPlugin` 注册表 | **实测耦合泄漏率 34.6%**（业务层直接 import 中间件 SDK 的比例，七仓最高，主因是 `api/routers/*` 自取 DB session）；但**改动点 blast radius 很小**：`KnowledgeExecutor` 7 个调用者、`KnowledgeBaseFactory` 8 个、`get_arq_pool` 4 个（换向量库/换队列很便宜），**真正贵的是 `get_minio_client` 的 85 个调用者**（必须换服务端而非改客户端）；另有 POSIX 专有调用 7 文件 / 17 处 | 2 |

---

## 4. 为什么不是另外六个

### adk-python（81 分）—— 评测与 CLI 的教科书，但不是平台
- 强：`adk eval` + `LocalEvalService` + 轨迹评测器族（rubric/tool-parameter/multi-turn）是全行业最细的；`to_mcp_server` 让"把 agent 变成 MCP 工具"变成一行。
- 致命：**C3 完全缺位**——没有 parser、没有 chunker、没有向量库，RAG 只能外接 Vertex AI RAG Engine。要补成 agno 的水平 = 重写一个 `knowledge/` 层，4–6 人周，且会与 ADK 的 `Runner/SessionService` 抽象打架。
- 定位：**把 `evaluation/trajectory_evaluator.py` 与 `rubric_based_multi_turn_trajectory_evaluator.py` 作为 Agno `ReliabilityEval` 的增强参考**（同为 Apache-2.0，可移植）。

### agentscope（77 分）—— 企业应用层最好的"零件库"
- 强：`app/` 是一个成品级 FastAPI 平台 —— KB 服务（含 `_index_worker.py` 独立索引进程、`blob_store/_local.py` 本地存储）、MCP Hub、Skill Hub、`channel/{dingtalk,feishu,discord}`、`access/_policy.py`、`workspace_manager/_local_workspace_manager.py`、`scheduler/`。
- 致命：**C1 无 MCP 出口（0 行 FastMCP）+ C4 无任何评测**。两条都是"必须从零写"的硬缺口。
- 定位：**Agno fork 的一号零件来源**——把 `app/rag/*`、`app/channel/_feishu|_dingtalk/*`、`app/access/_policy.py` 移植过来，Apache-2.0 对 Apache-2.0，法务无阻碍。

### deepagents（74.6 分）—— 最像 Claude Code，但不是知识平台
- 强：C2 异步子 Agent 取消、`backends/_windows_process.py` 的 Windows 适配、`middleware/skills.py` 的 Skill 体系，都是同类最佳。
- 致命：**C3 = 0（无 RAG）、C4 依赖 LangSmith/Harbor 外部服务**。它的定位是编码 agent harness，不是企业知识平台。
- 定位：若要给平台加"代码/文件类子 Agent"，抄它的 `middleware/async_subagents.py` 与 `backends/` 抽象。

### bisheng（61.6 分）—— 功能最全，但 C6 是硬墙
- 强：真正有 MCP Server（`bisheng/open_mcp/`）、RAG 最重、多智能体工作流成熟、自带 `selfcheck` 自检体系。
- 致命：16 个容器服务。要进程化必须解决：Redis（Windows 无官方构建）、Milvus（强依赖 etcd + MinIO）、OpenFGA（Go，可编 Windows 但需重写存储假设）、ES（Java，可跑但要调 JVM）、`docker-socket-proxy` + `code-runner`（**本质就是容器沙箱，进程化等于重写执行隔离**）。
- 工作量估算：**12–16 人周仅完成"能跑起来"**，之后 C9 的耦合问题才开始显现。不推荐。

### Yuxi（57.2 分）—— 架构值得抄，底座不能选
- 强：**C2 协作语义最贴近需求原文**（`cooperation/tools.py` 的 create/wait/cancel_turn 是真·模型级工具 + 持久化状态机 + 深度并发治理）；**七仓中唯一有 KB 级可见性 ACL**（`knowledge/services/access.py`）；有**知识库 MCP Server**（`knowledge/mcp/server.py`，5 个只读工具）；知识评测两层齐全（`evaluation/metrics.py`：retrieval recall/precision/f1@k + answer judge_correctness）+ 评测集自动生成（`benchmark_generation.py`）；外接第三方 RAG 有现成适配器（`implementations/dify.py`）。
- 扣分：14 个服务；三处 copyleft（MinIO 服务端 AGPL / MinerU AGPL / Neo4j GPL）+ Redis 7.4（RSAL/SSPL）；沙箱挂 docker socket；`fcntl` / `os.O_DIRECTORY` / `os.setsid` 等 POSIX 专有调用 7 文件 17 处；内部 MCP 地址写死 `http://api:5050`（且被单测锁定）；版本为 `0.8.1.beta2`。
- 定位：**C2 协作模型、KB 级 ACL、检索/答案评测指标、Dify 适配器、`YuxiPlugin` 契约 —— 这五项是本方案最值得移植的部分**（MIT，兼容）。

### openagent（52.2 分）—— 差距最全面
- 强：MIT 最宽松，Flask + LangGraph + Weaviate 结构直白，有 `evaluation_service` + `dataset_entity` 的评测雏形。
- 致命：**无 MCP Server、无 CLI、沙箱依赖百度 CFC 云函数、Weaviate 无 Windows 构建**。四项里任意一项都超出"二开"的合理范围。

---

## 5. 推荐方案：Agno 二开蓝图

### 5.1 目标架构（Windows 单机全进程）

```mermaid
graph TB
    subgraph IF["① 对外接口层"]
        CLI["agctl CLI<br/>Typer+Rich<br/>run/chat/eval/kb/mcp/serve"]
        MCP["/mcp Streamable HTTP<br/>FastMCP + OAuth + scopes<br/>cancel_run / get_session_runs"]
        REST["/api REST + OpenAPI<br/>19 个 router"]
    end

    subgraph CORE["② 编排内核 agno"]
        AG["Agent"]
        TM["Team / Workflow<br/>dispatch · wait · cancel · HITL"]
        SK["Skills<br/>loaders/local"]
        MCPC["MCP Client<br/>tools/mcp"]
    end

    subgraph RAG["③ 知识层（agno knowledge + agentscope 移植）"]
        KB["KB 管理服务<br/>CRUD/上传/索引任务"]
        IDX["Index Worker<br/>独立进程"]
        PR["Parser<br/>pdfplumber+pypdf+python-docx+xlsx+pptx+PaddleOCR"]
        CK["Chunker<br/>fixed/recursive/semantic/markdown"]
        VDB[("pgvector<br/>（复用 PG）")]
        RR["Reranker<br/>bge-reranker-v2-m3"]
        EXT["KnowledgeProtocol<br/>→ 外部 RAG 服务"]
    end

    subgraph EVAL["④ 评测层 agno eval"]
        E1["SearchEval 检索"]
        E2["AccuracyEval 答案"]
        E3["ReliabilityEval 轨迹<br/>+ ADK rubric 增强"]
        E4["PerformanceEval 系统"]
        ES["Suite 编排 + 门禁"]
    end

    subgraph INFRA["⑤ 基础设施（全部系统进程）"]
        PG[("PostgreSQL 16<br/>会话/记忆/评测/KB元数据/durable queue")]
        FS["本地 NTFS<br/>内容寻址存储"]
        LLM["LiteLLM Proxy<br/>→ 内网模型网关"]
    end

    CLI --> REST
    CLI --> MCP
    MCP --> AG
    REST --> AG
    AG --> TM
    TM --> SK
    TM --> MCPC
    AG --> KB
    KB --> IDX
    IDX --> PR
    PR --> CK
    CK --> VDB
    VDB --> RR
    KB --> EXT
    AG --> E1
    AG --> E2
    AG --> E3
    AG --> E4
    ES --> E1
    ES --> E2
    ES --> E3
    ES --> E4
    AG --> PG
    KB --> FS
    AG --> LLM
```

### 5.2 模块映射表（改哪个文件，别改哪个）

| 需求 | 直接复用 | 需要新增/移植 | 关键文件 |
|---|---|---|---|
| C1 CLI | `agno/client/os.py`（已是完整 SDK：`get_session_runs:2470`、`run_eval:3075`、`continue_agent_run`…） | `agctl` Typer 入口 | 新增 `libs/agctl/commands/{run,chat,eval,kb,mcp}.py` |
| C1 MCP | `os/mcp.py`、`os/mcp_auth{,_builtin,_agno}.py`、`os/config.py MCPConfig` | 只需配置 + 自定义 scope | 不动 |
| C2 子 Agent | `team/`、`workflow/`、`run/cancel.py`、`run/cancellation_management/`、`os/manager/background_runs.py`、`os/mcp_tasks.py` | Postgres 版 CancellationManager（复核更正：现只有 **InMemory / Redis 两个**，无 FileBased） | 新增 `run/cancellation_management/postgres_cancellation_manager.py` |
| C3 RAG | `knowledge/{reader,chunker,embedder,reranker}`、`vectordb/pgvector`、`os/routers/knowledge/` | KB 管理服务补齐（上传→任务→索引 worker）；Parser 换成非 AGPL 组合；**中文切分器重写**（agno `recursive.py:40` 只有 `["\n", "."]`）；**离线索引租约/心跳/重建** | 参考移植 `agentscope/app/rag/{_index_worker/__init__.py,knowledge_base_manager/}`（含 storage lease） |
| C3 引用回链 | `RunOutput.references`（只有数据，无协议） | 角标协议 + span 定位 + 句柄注册 + 导出 | 参考移植 `bisheng/citation/`（`citation_{handle,prompt_helper,registry,export}_service.py`）。**初版清单遗漏项** |
| C3 外部 RAG 样板 | `knowledge/protocol.py KnowledgeProtocol` | 无现成连接器 | 照抄 `Yuxi/modules/knowledge/implementations/dify.py`（只读 + 降级重试） |
| C4 评测 | `eval/{search,accuracy,reliability,performance,suite}.py` + `os/routers/evals/` | 轨迹层加 rubric 评分；**pass^k 多次运行聚合**；**多轮用户模拟器**；**评测集自动生成** | 移植 `adk/evaluation/{rubric_based_multi_turn_trajectory_evaluator.py,_eval_case_result_multi_run_aggregator.py,evaluation/simulation/}`；`Yuxi/modules/knowledge/evaluation/benchmark_generation.py` |
| C2/C4 数据底座 | — | 悬空 tool_call 修复（取消/崩溃后历史留 dangling tool_call，下一轮 400）；逐步骤轨迹 schema | 移植 `deepagents/middleware/patch_tool_calls.py`；轨迹 schema 参考 `openagent/internal/model/conversation.py MessageAgentThought` |
| C5 MCP 接入 | `tools/mcp/mcp.py` | — | 不动 |
| C5 Skill | `skills/` | — | 不动 |
| C5 Plugin（可选） | **agno 无插件机制** | 能力包 = skill 组 + MCP 组 + 工具组 + 两个钩子（`on_model_call` / `on_tool_call`）+ 显式注册表 | 参考 `Yuxi/modules/extensions/plugins/base.py`（`YuxiPlugin`）与 `registry.py`；钩子映射到 agno `hooks/`、`guardrails/`、`middleware/` |
| C2 纠偏（可选） | 只能 cancel 重来 | 运行中 steer / interrupt | 参考 `agentscope/app/_manager/_cancel_dispatcher.py` 的 `_interrupt_loop` |
| C6 部署 | `os/event_streams/in_memory.py`、`SqliteDb`/`PostgresDb`、`os/job_queue.py` | 关掉 Redis 路径，用 PG durable queue；**Windows 进程/管道执行底座**（agno `sandbox/runtime.py:11` 直接 `import fcntl`，Windows 不可用） | 配置层 + 移植 `deepagents/backends/_windows_process.py`（纯 stdlib `_winapi`/`msvcrt`） |
| C7 合规 | — | `AgentOS(telemetry=False)` + **`access_docs=False`**（`os/manager/config.py:142` 默认接 `docs.agno.com/mcp`）+ 环境变量；AGPL 替换 | `os/app.py:572`、`os/app.py:2503`、`os/manager/config.py:142` |
| C7 交付自检 | — | 部署期自检（依赖可达性/存储/权限/知识库探针） | 参考移植 `bisheng/selfcheck/`（app / iam / inf / kb 四组 checks + registry） |
| C1 MCP 鉴权增强 | `mcp_auth{,_builtin,_agno}.py` | 代办（OBO）身份 + 逐次 scope 判定 + 工具领域分组 | 参考 `bisheng/open_mcp/{auth.py:47 X-On-Behalf-Of, registry.py:66 TOOL_DEFINITIONS}` |
| 通道（加分项） | `os/interfaces/{slack,msteams,telegram,whatsapp,github}` | 钉钉/飞书/企微 | 参考移植 `agentscope/app/channel/_feishu/`、`_dingtalk/` |

---

## 6. 落地技术栈清单

### 6.1 运行时与部署（C6）

| 类别 | 选型 | 理由 / 备注 |
|---|---|---|
| Python | **3.12.x**（64 位） | 3.13 生态仍有坑；锁定 3.12 最稳 |
| 包管理 | **uv** | 比 pip 快一个量级，支持 lockfile，Windows 原生 |
| Web 框架 | **FastAPI + uvicorn**（`--workers 1`） | AgentOS 本身就是这个栈；**Windows 上 uvloop 不可用，接受 asyncio 默认事件循环** |
| 反向代理 | **Caddy for Windows**（单 exe） | 自动 TLS、配置比 nginx 简单，无额外服务 |
| 进程守护 | **WinSW** 或 **NSSM** | 把 `uvicorn`、`index-worker`、`litellm` 注册成 Windows 服务；不要用 `agno up`（它是 docker-compose 封装） |
| 配置 | `pydantic-settings` + `.env` | AgentOS 已内置 |
| 打包 | `shiv` / `pex`（可选 PyInstaller） | 内网离线分发 |

### 6.2 数据与存储

| 类别 | 选型 | 备注 |
|---|---|---|
| 关系库 | **PostgreSQL 16（Windows 官方安装包）** | 会话、记忆、评测结果、KB 元数据、**durable queue 全放这里** |
| 队列 | **PG 表 + `FOR UPDATE SKIP LOCKED`** | **不引入 Redis**（Windows 无官方构建，且 agno 的 job_queue 可落 DB） |
| 向量库 | **pgvector**（首选）/ **Qdrant 单机版** 或 **LanceDB**（次选） | `agno/vectordb/pgvector/` 与 `qdrant/`、`lancedb/` 都现成。⚠️ **原推荐 Milvus Lite 有坑**：`milvus-lite` 只发 Linux/macOS wheel，**Windows 装不上**（Agentscope 的 `_vdb/_milvus_lite.py` 在 Windows 上不可用），故降级为备选之外 |
| 文件存储 | **本地 NTFS + 内容寻址（sha256）** | **不要 MinIO**（AGPL）；`agentscope/app/rag/blob_store/_local.py` 可直接抄 |
| 缓存 | 进程内 LRU（`cachetools`） | 不引入 Redis/Memcached |

### 6.3 模型与推理

| 类别 | 选型 | 备注 |
|---|---|---|
| 模型网关 | **LiteLLM Proxy** | OpenAI 兼容，统一鉴权/限流/计费/降级，内网单进程 |
| 通用模型 | **Qwen3-32B / Qwen3-72B**（vLLM 生态最优）或 GLM-4.5、DeepSeek-V3 | 中文与工具调用兼顾 |
| 推理后端 | **llama.cpp `llama-server.exe`（CUDA 构建）** 或 **Ollama for Windows** | ⚠️ **vLLM 不支持原生 Windows，只能 WSL2——与 C6 冲突**。若必须 vLLM，则需 C6 例外审批 |
| Embedding | **bge-m3**（多语、长文本、dense+sparse） | 走 `sentence-transformers` 本地加载，或 infinity server |
| Rerank | **bge-reranker-v2-m3** | `agno/knowledge/reranker/sentence_transformer.py` 现成 |
| OCR | **PaddleOCR** 或 **RapidOCR（ONNX）** | **避开 PyMuPDF / MinerU（AGPL）** |

### 6.4 RAG 组件（C3）

| 层 | 选型 | 备注 |
|---|---|---|
| PDF 解析 | **pdfplumber（版面/表格）+ pypdf（文本/元数据）** | 纯 BSD/MIT；刻意不用 PyMuPDF |
| Office | `python-docx` / `openpyxl` / `python-pptx` | 均为 MIT/BSD |
| 复杂版面 | `unstructured`（Apache-2.0，可选） | 慎用其 `unstructured-inference` 的重依赖 |
| 切分 | agno 内置 9 种 chunker **+ 必须自研中文分隔符** | ⚠️ agno `recursive` 只按 `["\n", "."]` 切（`knowledge/chunking/recursive.py:40`），中文句末是 。！？； → 默认行为会把整段中文按换行切碎。改为 `["\n\n", "\n", "。", "！", "？", "；", "，", " "] + 层级保护`；或直接移植 Yuxi `chunking/ragflow_like/`（6 种 parser + 中文 token 计数） |
| 混合检索 | pgvector dense + PG 全文/`pg_trgm` sparse | 避免额外引 ES |
| 外部 RAG | `agno KnowledgeProtocol` 适配器 | 把第三方 RAG 的 HTTP API 包成 Knowledge，一行注册 |
| 引用回链 | 移植 bisheng `citation/` 四服务 | 角标 → 原文 span 定位 → 导出；agno 的 `references` 只有数据没有协议，这决定 RAG 能否验收 |
| 知识 ACL | 参考移植 Yuxi `knowledge/services/access.py`（`visible_knowledge_bases(uid, selection)`，KB 级可见性） | 补齐 agno 在细粒度知识权限上的空白（agno 的 authz 是 API/资源级） |

### 6.5 评测组件（C4）

| 层 | 主力 | 补充 |
|---|---|---|
| 检索层 | **agno `SearchEval`** | RAGAS 的 context_precision / recall（Apache-2.0）做交叉验证 |
| 答案层 | **agno `AccuracyEval`** | RAGAS faithfulness / answer_relevancy |
| 轨迹层 | **agno `ReliabilityEval`** + 移植 ADK 的 rubric 轨迹评测 | 不做 LLM-as-judge 单点依赖，保留确定性的工具调用 diff |
| 系统层 | **agno `PerformanceEval`** | **EvalScope** 做压测与端到端 perf（覆盖 embedding/reranker/LLM 全链路） |
| 多次运行聚合 | **必须新增**（agno 只有单次 `pass_rate`） | 移植 adk `_eval_case_result_multi_run_aggregator.py`：pass^k、`cross_run_criteria`、`max_crashed_runs`（区分"失败"与"崩溃未评估"） |
| 多轮模拟 | **必须新增** | 移植 adk `evaluation/simulation/`（`UserSimulator` + `LlmBackedUserSimulator` + personas + 逐轮质量评测） |
| 评测集生成 | **必须新增** | 移植 Yuxi `benchmark_generation.py`（锚点 → 邻居/PPR → LLM 出题，带 worker 池与有序重排、进度回调、取消回调） |
| 门禁 | **promptfoo**（CI 回归 + 红队） | 与 Suite 结果对接，卡阈值 |
| 标注 | Label Studio（可选，注意其企业版功能边界） | 评测集人工标注 |

### 6.6 工程与合规

| 类别 | 选型 |
|---|---|
| 可观测 | OpenTelemetry SDK → 本地 collector；日志 `logging` + RotatingFileHandler；指标 `prometheus_client` + VictoriaMetrics（Apache-2.0）。**Grafana 本体 AGPLv3，只作内部运维、不随交付物分发** |
| 依赖审计 | `pip-licenses`（许可证清单）+ `pip-audit`（CVE）+ `cyclonedx-py`（SBOM） |
| 许可证黑名单 | 交付物中禁止出现 `GPL-2.0/3.0`、`AGPL-3.0`、`SSPL`、`BUSL`；CI 里卡住 |
| 遥测关闭 | `AgentOS(telemetry=False)` + `Agent(telemetry=False)`/`AGNO_TELEMETRY=false` + **`access_docs=False`** + 不设置 `AGNO_API_RUNTIME`；断掉 `hub` 的 GitHub/ClawHub 外联。**用抓包验证无 `os-api.agno.com` / `docs.agno.com` 出站** |
| 代码规范 | `ruff` + `mypy`（agno 上游已用 ruff） |

---

## 7. 实施路线图与工作量

| 阶段 | 内容 | 产出 | 人周 |
|---|---|---|---|
| P0 立项验证（2.5 周） | fork agno，Windows 上跑通 AgentOS + 本地模型；关遥测与 `access_docs`；量化基线（QPS/首字延迟）；**验证三个已知坑**：① `recursive.py:40` 中文切分 ② 无 PG 版 CancellationManager ③ `fcntl` 沙盒在 Windows 不可用 | 可行性报告 + 基线数据 | 2.5 |
| P1 接口层（4 周） | `agctl` CLI（run/chat/serve/eval/kb/mcp）；MCP `/mcp` 接入 Claude Code 验证；OAuth + scope；**移植 bisheng 的 OBO 代办（`X-On-Behalf-Of`）与领域化工具分组** | C1 交付 | 4 |
| P2 知识层（7 周） | KB 管理服务（移植 agentscope `app/rag`）；**中文切分器重写**；**离线索引租约/心跳/重建**；非 AGPL parser 替换（**bisheng 干净 parser 挑选，避开 6 个 fitz 文件**）；pgvector + bge-m3 + reranker；KnowledgeProtocol 外部 RAG 适配 | C3 交付 | 7 |
| P3 评测层（6 周） | 四层评测接入 AgentOS 路由；移植 ADK rubric 轨迹评测 + **pass^k 聚合** + **多轮用户模拟器**；移植 Yuxi **评测集自动生成**；EvalScope + promptfoo 接门禁 | C4 交付 | 6 |
| P4 编排加固（2.5 周） | Postgres CancellationManager；**dangling tool_call 修复**；Workflow HITL 场景验证；子 Agent 超时/重试/预算 | C2 交付 | 2.5 |
| P5 企业化（4 周） | 用户/角色/**KB 级 ACL**；审计日志（`os/authz/audit.py` 扩展）；钉钉/飞书通道（可选） | C7 交付 | 4 |
| P6 运维与交付（3 周） | WinSW 服务化、日志轮转、备份恢复、SBOM、许可扫描、部署脚本；**bisheng selfcheck 式部署自检**；**Windows 进程/管道执行底座** | 可交付安装包 | 3 |
| P7 联调与压测（3 周） | 端到端回归、故障注入、性能调优、文档 | 验收 | 3 |
| **合计** | | | **32 人周（≈8 人月）**（P5 通道不做则 29.5） |

若额外要自研管理控制台：+6~10 人周（接口已由 19 个 router 提供，纯前端工作）。

---

## 8. 合规红线检查清单（上线前逐项打勾）

- [ ] `AgentOS(telemetry=False)` + `Agent(telemetry=False)` / `AGNO_TELEMETRY=false`，且 `AGNO_*` 环境变量中无遥测端点
- [ ] **`access_docs=False`**（`os/manager/config.py:142` 默认接 `https://docs.agno.com/mcp`）；抓包确认无 `os-api.agno.com` / `docs.agno.com` 出站
- [ ] 全链路 `pip-licenses` 输出中无 GPL/AGPL/SSPL；**特别检查 pymupdf、minio、MinerU、PyMuPDF、Grafana、Neo4j**
- [ ] 向量库选 **pgvector**（或 Qdrant/LanceDB），**未引入 Milvus 集群版**（依赖 etcd + MinIO）；**未误用 Milvus Lite**（`milvus-lite` 无 Windows wheel）
- [ ] 未引入 Redis（Windows 无官方构建，且属额外攻击面）
- [ ] 模型网关 LiteLLM 的出网规则：仅允许内网地址，DNS 层面封禁公网
- [ ] Agentscope 移植代码保留 `NOTICE` 与版权头（Apache-2.0 §4）
- [ ] ADK 移植代码同上；若复制 Google 源文件，保留其 Apache 头
- [ ] **移植 bisheng RAG 组件前逐文件 `grep -l "import fitz\|pymupdf"`**：`loader/{mineru_v4,minicpm_ocr,paddle_ocr,etl4lm}.py`、`loader/utils/md_from_pdf.py`、`transformer/thumbnail.py` 六文件命中即弃（AGPL）；`loader/ofd.py` 等干净文件可移植
- [ ] 所有 Skill / Plugin 来源可追溯，禁用未经审核的第三方 Skill 市场包
- [ ] MCP 出口工具清单已评审（`cancel_run` 是 destructive hint，需权限卡口）
- [ ] 审计日志覆盖：登录、Agent 调用、KB 变更、评测执行、MCP 工具调用
- [ ] **中文切分已改**（`recursive.py:40` 的 `["\n","."]` 必须替换），并做了切块质量抽检（抽样看块长/句读完整性/跨段切割率）
- [ ] **PG 版 CancellationManager 已上线**，并在多 worker 场景验证"取消能跨进程生效"（否则会静默失效）
- [ ] **pass^k 与崩溃容忍阈值已写进验收口径**（例：跑 5 次 ≥4 次通过，crashed 单列）

---

## 9. 风险登记

| # | 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|---|
| R1 | Agno 上游迭代快，fork 后合并冲突大 | 高 | 中 | 改动集中在**新增目录**（`agctl/`、`knowledge_service/`、`channels/`），内核文件尽量不改；每季度评估一次 upstream |
| R2 | `os/app.py`（4100+ 行）、`workflow.py`（7000+ 行）单文件过大，改错成本高 | 中 | 中 | 强制 codegraph 索引 + 改动前查 blast radius；关键文件加集成测试 |
| R3 | Windows 上无 vLLM，只能 llama.cpp/Ollama，长上下文吞吐偏低 | 中 | 高 | 早做压测；或申请一台 Linux GPU 节点做推理、Windows 只跑平台（需 C6 例外） |
| R4 | 官方控制台 UI 在 `os.agno.com`，内网不可用 | 确定 | 低（C1–C9 未要求 UI） | 一期纯 CLI + Swagger；二期自研控制台 |
| R5 | Postgres 版 CancellationManager 需自研，取消语义在断连场景下需重新验证 | 中 | 中 | 复核更正：**上游只有 InMemory 与 Redis 两个实现，没有 `FileBasedCancellationManager`**。一期先固定单 worker + InMemory 运行，二期直接上 PG 版并做多 worker 取消联调（约 0.5 人周） |
| R6 | 知识层细粒度 ACL 需自建（agno 的 authz 是 API/资源级，不是文档级） | 高 | 中 | 移植 Yuxi `modules/knowledge/services/access.py` 的 KB 级可见性模型（`visible_knowledge_bases(uid, selection)`），或按 KB 维度做 tenant 隔离 |
| R7 | Agentscope / ADK 代码移植后的维护分裂 | 中 | 低 | 移植时写清楚来源 commit 与差异，保持"薄适配层"形态 |

---

## 10. 一句话回答

**选 Agno 二开。** 它是七个仓库里唯一在 C1（MCP 原生出口）、C4（四层评测齐全且 API 化）、C6（零容器强制依赖）三条硬需求上同时不欠账的项目；Agentscope 作企业应用层零件库、ADK 作轨迹评测参照实现，三者同为 Apache-2.0，可以合法合并进同一个 fork。
Bisheng / Yuxi / openagent 功能更"开箱即用"，但它们的开箱即用建立在 Redis + Milvus/Weaviate + OpenFGA + 容器沙箱之上，把这套搬到 Windows 纯进程的代价（bisheng 12–16 人周仅到"能跑"，Yuxi 约 2.5–3 人月且仍处 beta）已经超过从 Agno 补功能（**32 人周含交付**，见第 7 节）的代价，且叠加了 AGPL/GPL 的合规风险。按 C9 的口径衡量"架构是否合理、是否方便二开"，它们输在架构假设而非功能清单。

---

## 附录 A · 2026-12-29 源码复核记录（本次修订的 8 处）

复核方式：对本文中所有**可证伪断言**逐条回源码验证（`文件:行号`），只保留有证据的结论。以下为修订明细。

| # | 位置 | 原结论 | 复核后 | 证据 |
|---|---|---|---|---|
| 1 | §0 理由1 / §3 C1 表 | Yuxi 无 MCP Server（C1=2） | **有**知识库级 MCP Server，C1=3 | `Yuxi/backend/yuxi/modules/knowledge/mcp/server.py:9-10,44,97-98,134` |
| 2 | §3 C4 表 | Yuxi 答案层 ❌ | ✅ `AnswerMetrics.judge_correctness` | `modules/knowledge/evaluation/metrics.py:54-58`（中文 judge prompt 在 :67-80） |
| 3 | §3 C2 段 | agno 取消管理器"三种"（InMemory/FileBased/Redis） | **两种**（InMemory/Redis），无 FileBased | `agno/run/cancellation_management/` 仅 `in_memory_cancellation_manager.py`、`redis_cancellation_manager.py` |
| 4 | §3 C3 表 | agno vectordb 24 个后端 | **21 个**（chunker 9 种不变） | `ls agno/vectordb/` 21 目录 |
| 5 | §3 C3 表 | Yuxi ACL 在 `modules/knowledge/access.py` | `modules/knowledge/services/access.py` | `visible_knowledge_bases(uid, selection)` |
| 6 | §3 C7 表 | Yuxi 的 `minio>=7.2.7` 是 AGPL 依赖 | **`minio` Python SDK 是 Apache-2.0**；AGPL 来自部署的 MinIO **服务端本体** | PyPI 许可；`pymilvus` 同为 Apache-2.0 |
| 7 | §6.2 | 次选向量库 Milvus Lite | **不可用于 Windows**（`milvus-lite` 只发 Linux/macOS wheel） | 降级为 pgvector / Qdrant / LanceDB |
| 8 | §9 R5 | 先用 `FileBasedCancellationManager`（上游已带）过渡 | 上游**无此类**；改为一期单 worker + InMemory | 同 #3 |

### 同时补入的遗漏项（原文档未覆盖）

1. **agno 中文切分硬伤**：`knowledge/chunking/recursive.py:40` 分隔符只有 `["\n", "."]`。
2. **agno 第二个默认外发开关**：`os/manager/config.py:142 access_docs=True` → 默认接 `https://docs.agno.com/mcp`。
3. **C4 运营级三缺**：pass^k 聚合（adk）、多轮用户模拟器（adk）、评测集自动生成（Yuxi）。
4. **部署自检**：bisheng `selfcheck/`（app/iam/inf/tools/kb 四组 checks + registry）。
5. **离线索引流水线**：agentscope `app/rag/index_worker/`（含 storage lease），解决 `Knowledge.add()` 无任务态的问题。
6. **MCP 代办（OBO）**：bisheng `open_mcp/auth.py:47` `X-On-Behalf-Of` + scope 标记 + `current_mcp_scope` ContextVar。
7. **悬空 tool_call 修复**：deepagents `middleware/patch_tool_calls.py`（取消/崩溃后历史留 dangling tool_call，下一轮直接 400）。
8. **引用回链子系统**：bisheng `citation/`（handle / prompt_helper / registry / export 四服务）。
9. **Windows 进程底座**：deepagents `backends/_windows_process.py`（纯 stdlib `_winapi`/`msvcrt` 管道轮询），可直接替换 agno 中 `sandbox/runtime.py:11` 的 `fcntl`。
10. **运行中纠偏（steering）**：agentscope `_cancel_dispatcher._interrupt_loop`。

---

## 附录 B · 配套《Agno 二开-可借鉴组件清单》的勘误

该清单的 21 项整体成立且比本文更细（P0 13.3 人周 + P1 12 人周 + P2 7 人周），但有 3 处需修正：

| 位置 | 原文 | 应为 |
|---|---|---|
| 第 6 行「许可」总述 | "全部可合法移植，只需保留版权头与 NOTICE" | 成立，但**必须加前置动作**：逐文件 `grep -l "import fitz\|pymupdf"`。bisheng `knowledge/rag/` 下 **6 个文件**是 AGPL（`mineru_v4`/`minicpm_ocr`/`paddle_ocr`/`etl4lm`/`md_from_pdf`/`thumbnail`），其余 10 个 transformer 与 `loader/ofd.py` 干净 |
| 第 29 行「#16 借 bisheng OFD/bbox」 | 未标注许可风险 | 补注同上：**只借 `ofd.py` / `pdf.py` 等干净文件**，OCR 与缩略图类一律不借，否则把 AGPL 拉进 Apache-2.0 分叉 |
| 第 163 行「#13 借 Yuxi `knowledge/access.py`」 | 路径错误 | `modules/knowledge/services/access.py`（KB 级可见性 ACL）；另可补：Yuxi 还有知识库 MCP Server 与 Dify 适配器两个可借件 |

---

## 附录 C · C9 复核：为什么"不对 bisheng / Yuxi 做改造"

C9 明确要求**不因 Docker 一票否决**，只按"架构是否合理、是否方便二开"判定。两条红线性质不同：

| | Yuxi | bisheng |
|---|---|---|
| 容器角色 | 装中间件 + 跑沙盒（**部署层**） | **执行引擎**：`src/runtime-manager/` 159 文件 / 4.2 万行容器编排器（`docker_backend.py`、`container_runner.py`、`oci_assembler.py`、完整 K8s 客户端）+ `code-runner` + `docker-socket-proxy` |
| 关掉容器的后果 | 换成 Garnet/SeaweedFS/pgvector + 加一个 `local` 沙盒 provider，**功能不减** | 关 `app_runtime`(F054) = **失去应用工厂**（平台核心能力） |
| 改造面 | 可枚举：POSIX 7 文件 / 17 处、硬编码 compose 地址 2 处、5 中间件可替、沙盒 provider 已有 `Protocol` 契约 | 换运行时模型：安装 5 套中间件 + 重做执行隔离 + 4 个内置技能依赖的 Linux 二进制重写 |
| 估算 | 约 2.5–3 人月 | 12–16 人周**仅到"能跑"** |
| 改完还欠什么 | C4 缺轨迹与系统两层（+1 人月）、C1 缺平台 MCP 与 Python CLI（+0.8 人月）、版本仍在 beta | C4 只有答案层、MCP Client **禁用 stdio**、`tenant`/`user` 交织导致改动易破 |

**结论**：Yuxi 属于"改造后可用，但改完仍是 beta 产品 + 三处 copyleft 需替换"；bisheng 属于"容器即架构假设"。而 agno 在 C1（MCP 原生）/C4（四层齐）/C6（零中间件）三条硬需求上**无需改造即达标**，缺的部分都是**加法**（CLI、pass^k、中文切分、引用协议）。所以在 C9 口径下，选 agno 的理由是**总成本与风险更低**，不是"因为 Docker"。

> 若未来出现 C6 例外（允许一台 Windows 装 Docker，或另有一台 Linux），bisheng 会立刻变成该场景下的最优解——它的企业治理（constitution + arch-guard 机器守卫、多租户 ReBAC、19 个规范 MCP 工具含 OBO）是七仓最强的。
