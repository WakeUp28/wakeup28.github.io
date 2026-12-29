# 企业 AI 平台二开选型评估（C1–C9）
## 七仓源码级复核 · 2026-12-28

> 评估对象：`D:\ai` 下已建 codegraph 索引的 7 个仓库 —— adk-python、agentscope、agno、bisheng、deepagents、openagent、Yuxi
> 方法：codegraph 符号级探查 + 依赖清单/许可证核查 + docker-compose 拓扑比对；全部结论可回溯到 `文件:行号`
> 口径变化：本轮新增 C7（许可与合规）、C8（Python 栈）、C9（**允许在原仓库改造，不因 Docker 一票否决**）。因此上一轮"见 Docker 即淘汰"的结论作废，改为按"架构合理性 + 二开成本"打分。

---

## 0. 结论（一页版）

**选择 Agno（Apache-2.0）作为二开底座。**

理由只有三条，但每条都是别人补不上的：

1. **C1 的 MCP 出口是原生能力，不是外挂。** `agno/os/mcp.py` 用 FastMCP 直接挂在 AgentOS 上，自带 OAuth、服务账号 scope、工具级权限，以及 `cancel_run` / `continue_run` / `get_session_runs` 三个生命周期工具（`os/mcp.py:3595`、`os/app.py:1138`）。其余 6 个仓库里，只有 ADK 和 Bisheng 有 MCP Server 出口，Agentscope / deepagents / openagent / Yuxi 都没有。
2. **C4 的四层评测是唯一"全须全尾"的。** `eval/search.py:261 SearchEval`（检索层）、`eval/accuracy.py:156 AccuracyEval`（答案层）、`eval/reliability.py:80 ReliabilityEval`（Agent 轨迹/工具调用层）、`eval/performance.py:194 PerformanceEval`（系统层），外加 `eval/suite.py:106 Suite` 做统一编排，并且已经暴露成 REST（`os/routers/evals/evals.py:699`）。ADK 有轨迹层但没有检索层；Agentscope、Bisheng 没有评测模块；Yuxi / openagent 只有检索层。
3. **C6 是零改造成本。** AgentOS 就是一个 FastAPI 应用（`os/app.py:4079 serve()` 内部 `import uvicorn`），存储可落 SQLite/PostgreSQL，事件流有 `in_memory` 实现（`os/event_streams/in_memory.py`），Redis 只是可选后端。**没有任何一条强制 Docker 的路径**。而 Bisheng / Yuxi / openagent 三个"开箱即用平台"必须先干掉 Redis + Milvus/Weaviate/OpenFGA，才能谈进程化。

**必须接受的三个代价（已在第 5、7 节给出解法与工作量）：**

| 缺口 | 影响 | 补法 | 工作量 |
|---|---|---|---|
| 无对外调用 CLI（`agno` 命令只是运维脚手架 `agnoctl`：up/down/status/create/tokens） | C1 的 CLI 形态缺失 | 基于 `agno.client.os` 写 Typer CLI | 1.5–2 人周 |
| 无内置管理前端（控制台 UI 托管在 `os.agno.com`，源码里没有 `package.json`） | 内网无法用官方控制台 | 自研 Vue/React 控制台 or 纯 CLI 运维 | 6–10 人周（可选） |
| 无国内 IM 通道（只有 Slack/Teams/Telegram/WhatsApp/GitHub A2A/AG-UI） | 钉钉/飞书/企微接入 | 移植 Agentscope 的 channel 适配器 | 2–3 人周 |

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
| Yuxi | 2 | 4 | 5 | 2 | 4 | 1 | 2 | 4 | 2 | **54.8** | ❌ 基础设施耦合太深 |
| openagent | 1 | 3 | 3 | 3 | 3 | 1 | 4 | 4 | 3 | **52.2** | ❌ 无 MCP 出口 |

分档：≥85 可直接立项；70–85 可做组件来源，不做底座；<65 不建议。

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
| Yuxi | ❌ `modules/extensions/mcp/` 是客户端 + 网关 | ❌ | 2 |
| openagent | ❌ 全仓 MCP 仅出现在 `skills/catalog/migrate-to-codex/` 迁移脚本里 | ❌ Flask REST only | 1 |

### C2 多智能体协作

- **agno（5）**：`Team` + `Workflow` 双编排；取消语义最完整 —— `run/cancel.py:69 cancel_run()` 被 27 处调用，覆盖 agent/team/workflow 三层；`run/cancellation_management/` 提供 `InMemory` / `FileBased` / `Redis` 三种管理器（TTL 清理）；`workflow.py:6671 continue_run()` 支持暂停-确认-续跑；`cancel-before-start` 有专门测试。
- **agentscope（5）**：`TeamPipeline` + `app/_tool/_team_{create,say,delete}.py` + `_manager/_cancel_dispatcher.py` + `_background_task_manager.py` + `_subagent_hitl.py`；子 Agent 派发是一等公民。
- **adk（5）**：`sub_agents` / `transfer_to_agent` + Task API + A2A 取消（`a2a/executor/utils.py:83 cancel()`，带 abort_signal + 幂等终态事件）。
- **deepagents（5）**：`middleware/subagents.py` + `middleware/async_subagents.py`，异步派发与取消是它最强的部分，`test_async_subagents.py` 覆盖线程/进程两种 backend。
- bisheng（4）/ Yuxi（4）：都有多智能体或工作流，但状态机与取消语义不如前四者规整。
- openagent（3）：LangGraph 工作流为主，多智能体属编排层拼装。

### C3 RAG

| 仓库 | 内置能力 | 外接第三方 | 得分 |
|---|---|---|---|
| **agno** | `knowledge/` 完整栈：reader 22 种（pdf/docx/xlsx/pptx/csv/md/web/arxiv/youtube/s3/gcs/sharepoint…）、chunker 9 种（含 `agentic`、`semantic`、`code`、`row`、`page`）、embedder 19 种、reranker 6 种（含 MMR、recency）；**vectordb 24 个后端**（codegraph 确认 `VectorDb` 有 24 个实现，含 pgvector / qdrant / lancedb / lightrag） | ✅ `knowledge/protocol.py KnowledgeProtocol` —— 任意外部 RAG 服务包一层即可 | 5 |
| agentscope | `rag/_parser`（pdf/excel/image/ppt/text/word）、`_chunker`（approx_token / recursive_token / markdown_header）、`_vdb`（**milvus_lite 嵌入式** / qdrant / elasticsearch / mongodb / zvec）；`app/rag/` 还有 index_worker、knowledge_base_manager、blob_store(local/s3) | 🟡 `KnowledgeBase` 有 insert/search 钩子（`supports_prepared_writes`） | 5 |
| bisheng | 最"重"的 RAG：ES + Milvus + MinerU + 多种 parser + 图谱 | ✅ 知识库统一层（`knowledge_unification/test_mock_upstreams_contract`） | 5 |
| Yuxi | Milvus + Neo4j 图谱 + **唯一带知识 ACL**（`modules/knowledge/access.py`） | 🟡 | 5 |
| adk | **只有 `tools/retrieval` 适配器与 Vertex AI RAG Engine 绑定，仓内无向量库、无切分器** | 🟡 靠 GCP | 2 |
| deepagents | **无 `knowledge/`、无 vectordb、无 parser**，只有 `backends/` 文件系统与 context_hub | ❌ | 1 |
| openagent | Flask + Weaviate + retrieval_service | 🟡 | 3 |

### C4 全系统评测（分层）

| 层 | agno | adk | Yuxi | openagent | agentscope / bisheng / deepagents |
|---|---|---|---|---|---|
| 检索层 | ✅ `eval/search.py:261 SearchEval`（SearchCase / SearchCaseResult / 并发 run_one） | ❌ | ✅ `modules/knowledge/evaluation/{evaluator,metrics,benchmark_generation}.py` | 🟡 `retrieval_service` + `evaluation_service` | ❌ |
| 答案层 | ✅ `AccuracyEval`（LLM judge + `AccuracyAgentResponse` 结构化打分） | ✅ `final_response_match_v1/v2`、`rubric_based_final_response_quality_v1`、`hallucinations_v1`、`safety_evaluator` | ❌ | 🟡 `evaluation_case` | ❌ |
| 轨迹层 | ✅ `ReliabilityEval`（工具调用 diff：failed/missing/additional/argument_checks，且能递归聚合 team member 的执行证据 `_collect_member_evidence`） | ✅ `trajectory_evaluator.py` + `multi_turn_trajectory_quality_evaluator.py` + `rubric_based_multi_turn_trajectory_evaluator.py` + `_tool_parameter_match_evaluator.py` | ❌ | ❌ | ❌ |
| 系统层 | ✅ `PerformanceEval`（warm-up、tracemalloc 基线、p50/p95/avg/std、内存增长追踪） | 🟡 `_efficiency_evaluators.py` | ❌ | ❌ | ❌ |
| 编排/门禁 | ✅ `eval/suite.py Suite` + `Case`（judge_mode BINARY/阈值、scorer、expected_tool_calls、setup/teardown）+ REST `/eval-runs`、`/eval-suites/{id}/runs` | ✅ `LocalEvalService` + `adk eval` CLI + GCS 结果存储 | ❌ | ❌ | deepagents 的 `libs/evals` **依赖 LangSmith / Harbor 外部服务**，内网不可用 |

**结论：C4 只有 agno 四层齐全且已 API 化；adk 三层（缺检索）且质量最高；其余要么缺层要么依赖外网服务。**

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

> 补充一个所有人都会踩的坑：**Windows 上没有官方 Redis**。任何需要 Redis 的设计在 C6 下都必须换掉。Agno 的 `event_streams/redis.py`、`job_queue` 都有 in-process 替代，这是它 C6 拿满分的关键。

### C7 许可与合规

| 仓库 | 主许可证 | 传染性依赖 / 合规雷 | 遥测 / 云外联 | 得分 |
|---|---|---|---|---|
| **agno** | Apache-2.0 | vectordb 后端为可选 extra（`pymilvus` Apache-2.0）；无 AGPL 强依赖 | ⚠️ `AgentOS(telemetry=True)` 默认开启，`os/app.py:201 agent_os_telemetry_lifespan` 会向 Agno API 上报；`serve()` 打印 `https://os.agno.com/` 控制台地址。**内网必须显式关掉** | 4 |
| adk | Apache-2.0 | 无 AGPL 强依赖 | ⚠️ 默认 GCP 生态（Vertex/Cloud Run/GCS），需全部替换 | 5 |
| agentscope | Apache-2.0 | `pymilvus` 仅作为 vdb 之一 | ✅ 无强制外联；但 `hub/_skill/_claw_hub.py`、`hub/_mcp/_github_hub.py` 默认连公网 registry，需断 | 5 |
| deepagents | MIT | 无 AGPL | ⚠️ LangSmith 追踪与 `libs/evals` 的 Harbor 适配器依赖 LangChain 云服务 | 5 |
| bisheng | Apache-2.0（© DataElement） | ⚠️ `pymupdf==1.27.2.3`（**AGPL-3.0**，`pyproject.toml:63`）；镜像走 `cr.dataelem.com`；MinerU 集成 | 镜像源为厂商私有 registry | 3 |
| Yuxi | MIT | ⚠️ `minio>=7.2.7`（**AGPL-3.0**）、Neo4j 5.x **GPLv3**、MinerU **AGPL-3.0**，三个传染源叠一起 | 无 | 2 |
| openagent | MIT（© Haohao） | 依赖百度智能云 CFC 云沙箱 | ⚠️ 数据出网 | 4 |

> 合规结论：**只用 Apache-2.0 / MIT 主干 + 规避 AGPL**。Agno 的 `telemetry` 与 Agentscope 的 hub 外联是唯二需要在上线前显式关闭的开关，二者都在源码里可定位、可关，属可控项；Yuxi 的三个 AGPL/GPL 依赖属不可控项（除非整体替换 MinIO/Neo4j/MinerU）。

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
| Yuxi | `backend/yuxi/modules/{agents,knowledge,extensions,...}` | 模块化尚可 | 基础设施假设硬编码（Milvus/Neo4j/MinIO/沙箱），换一个要动一片 | 2 |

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

### Yuxi（54.8 分）—— 架构值得抄，底座不能选
- 强：唯一带知识库 ACL（`knowledge/access.py`）、协作树 + Turn-Run 状态机、知识评测（`knowledge/evaluation/`）。
- 致命：14 个服务 + 三处 AGPL/GPL（MinIO / MinerU / Neo4j）+ 沙箱挂 docker socket。C7 与 C6 同时踩雷。
- 定位：**`knowledge/access.py` 与 `evaluation/metrics.py` 作为权限模型与检索评测指标的参考**。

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
| C2 子 Agent | `team/`、`workflow/`、`run/cancel.py`、`run/cancellation_management/` | Postgres 版 CancellationManager（现只有 InMemory/FileBased/Redis） | 新增 `run/cancellation_management/postgres_cancellation_manager.py` |
| C3 RAG | `knowledge/{reader,chunker,embedder,reranker}`、`vectordb/pgvector`、`os/routers/knowledge/` | KB 管理服务补齐（上传→任务→索引 worker）；Parser 换成非 AGPL 组合 | 参考移植 `agentscope/app/rag/{_service/_index_worker.py,knowledge_base_manager/}` |
| C4 评测 | `eval/{search,accuracy,reliability,performance,suite}.py` + `os/routers/evals/` | 轨迹层加 rubric 评分（抄 ADK） | 参考移植 `adk/evaluation/rubric_based_multi_turn_trajectory_evaluator.py` |
| C5 MCP 接入 | `tools/mcp/mcp.py` | — | 不动 |
| C5 Skill | `skills/` | — | 不动 |
| C6 部署 | `os/event_streams/in_memory.py`、`SqliteDb`/`PostgresDb`、`os/job_queue.py` | 关掉 Redis 路径，用 PG durable queue | 配置层 |
| C7 合规 | — | `AgentOS(telemetry=False)` + 环境变量；AGPL 替换 | `os/app.py:572`、`os/app.py:2503` |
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
| 向量库 | **pgvector**（首选）/ **Milvus Lite 嵌入式**（次选，Agentscope 已验证） | 少一个进程；`agno/vectordb/pgvector/` 与 `agentscope/rag/_vdb/_milvus_lite.py` 都现成 |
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
| 切分 | agno 内置 9 种 chunker | 中文场景用 `recursive` + 自定义分隔符，或 `semantic` |
| 混合检索 | pgvector dense + PG 全文/`pg_trgm` sparse | 避免额外引 ES |
| 外部 RAG | `agno KnowledgeProtocol` 适配器 | 把第三方 RAG 的 HTTP API 包成 Knowledge，一行注册 |
| 知识 ACL | 参考移植 Yuxi `knowledge/access.py` 的目录树鉴权模型 | 补齐 agno 在细粒度知识权限上的空白 |

### 6.5 评测组件（C4）

| 层 | 主力 | 补充 |
|---|---|---|
| 检索层 | **agno `SearchEval`** | RAGAS 的 context_precision / recall（Apache-2.0）做交叉验证 |
| 答案层 | **agno `AccuracyEval`** | RAGAS faithfulness / answer_relevancy |
| 轨迹层 | **agno `ReliabilityEval`** + 移植 ADK 的 rubric 轨迹评测 | 不做 LLM-as-judge 单点依赖，保留确定性的工具调用 diff |
| 系统层 | **agno `PerformanceEval`** | **EvalScope** 做压测与端到端 perf（覆盖 embedding/reranker/LLM 全链路） |
| 门禁 | **promptfoo**（CI 回归 + 红队） | 与 Suite 结果对接，卡阈值 |
| 标注 | Label Studio（可选，注意其企业版功能边界） | 评测集人工标注 |

### 6.6 工程与合规

| 类别 | 选型 |
|---|---|
| 可观测 | OpenTelemetry SDK → 本地 collector；日志 `logging` + RotatingFileHandler；指标 `prometheus_client` + VictoriaMetrics（Apache-2.0）。**Grafana 本体 AGPLv3，只作内部运维、不随交付物分发** |
| 依赖审计 | `pip-licenses`（许可证清单）+ `pip-audit`（CVE）+ `cyclonedx-py`（SBOM） |
| 许可证黑名单 | 交付物中禁止出现 `GPL-2.0/3.0`、`AGPL-3.0`、`SSPL`、`BUSL`；CI 里卡住 |
| 遥测关闭 | `AgentOS(telemetry=False)` + 不设置 `AGNO_API_RUNTIME`；断掉 `hub` 的 GitHub/ClawHub 外联 |
| 代码规范 | `ruff` + `mypy`（agno 上游已用 ruff） |

---

## 7. 实施路线图与工作量

| 阶段 | 内容 | 产出 | 人周 |
|---|---|---|---|
| P0 立项验证（2 周） | fork agno，Windows 上跑通 AgentOS + 本地模型；关遥测；量化基线（QPS/首字延迟） | 可行性报告 + 基线数据 | 2 |
| P1 接口层（3 周） | `agctl` CLI（run/chat/serve/eval/kb/mcp）；MCP `/mcp` 接入 Claude Code 验证；OAuth + scope 打通 | C1 交付 | 3 |
| P2 知识层（5 周） | KB 管理服务（移植 agentscope `app/rag`）；非 AGPL parser 替换；pgvector + bge-m3 + reranker；KnowledgeProtocol 外部 RAG 适配 | C3 交付 | 5 |
| P3 评测层（3 周） | 四层评测接入 AgentOS 路由；移植 ADK rubric 轨迹评测；EvalScope + promptfoo 接门禁；首批评测集 | C4 交付 | 3 |
| P4 编排加固（2 周） | Postgres CancellationManager；Workflow HITL 场景验证；子 Agent 超时/重试/预算 | C2 交付 | 2 |
| P5 企业化（3 周） | 用户/角色/知识 ACL；审计日志（`os/authz/audit.py` 扩展）；钉钉/飞书通道（可选） | C7 交付 | 3 |
| P6 运维与交付（2 周） | WinSW 服务化、日志轮转、备份恢复、SBOM、许可扫描、部署脚本 | 可交付安装包 | 2 |
| P7 联调与压测（3 周） | 端到端回归、故障注入、性能调优、文档 | 验收 | 3 |
| **合计** | | | **23 人周**（P5 通道不做则 20） |

若额外要自研管理控制台：+6~10 人周（接口已由 19 个 router 提供，纯前端工作）。

---

## 8. 合规红线检查清单（上线前逐项打勾）

- [ ] `AgentOS(telemetry=False)`，且 `AGNO_*` 环境变量中无遥测端点
- [ ] 全链路 `pip-licenses` 输出中无 GPL/AGPL/SSPL；**特别检查 pymupdf、minio、MinerU、PyMuPDF、Grafana、Neo4j**
- [ ] 向量库选 pgvector 或 Milvus Lite，**未引入 Milvus 集群版**（依赖 etcd + MinIO）
- [ ] 未引入 Redis（Windows 无官方构建，且属额外攻击面）
- [ ] 模型网关 LiteLLM 的出网规则：仅允许内网地址，DNS 层面封禁公网
- [ ] Agentscope 移植代码保留 `NOTICE` 与版权头（Apache-2.0 §4）
- [ ] ADK 移植代码同上；若复制 Google 源文件，保留其 Apache 头
- [ ] 所有 Skill / Plugin 来源可追溯，禁用未经审核的第三方 Skill 市场包
- [ ] MCP 出口工具清单已评审（`cancel_run` 是 destructive hint，需权限卡口）
- [ ] 审计日志覆盖：登录、Agent 调用、KB 变更、评测执行、MCP 工具调用

---

## 9. 风险登记

| # | 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|---|
| R1 | Agno 上游迭代快，fork 后合并冲突大 | 高 | 中 | 改动集中在**新增目录**（`agctl/`、`knowledge_service/`、`channels/`），内核文件尽量不改；每季度评估一次 upstream |
| R2 | `os/app.py`（4100+ 行）、`workflow.py`（7000+ 行）单文件过大，改错成本高 | 中 | 中 | 强制 codegraph 索引 + 改动前查 blast radius；关键文件加集成测试 |
| R3 | Windows 上无 vLLM，只能 llama.cpp/Ollama，长上下文吞吐偏低 | 中 | 高 | 早做压测；或申请一台 Linux GPU 节点做推理、Windows 只跑平台（需 C6 例外） |
| R4 | 官方控制台 UI 在 `os.agno.com`，内网不可用 | 确定 | 低（C1–C9 未要求 UI） | 一期纯 CLI + Swagger；二期自研控制台 |
| R5 | Postgres 版 CancellationManager 需自研，取消语义在断连场景下需重新验证 | 中 | 中 | 先用 `FileBasedCancellationManager`（上游已带）过渡，再换 PG |
| R6 | 知识层细粒度 ACL 需自建（agno 的 authz 是 API/资源级，不是文档级） | 高 | 中 | 移植 Yuxi `knowledge/access.py` 的目录树模型，或按 KB 维度做 tenant 隔离 |
| R7 | Agentscope / ADK 代码移植后的维护分裂 | 中 | 低 | 移植时写清楚来源 commit 与差异，保持"薄适配层"形态 |

---

## 10. 一句话回答

**选 Agno 二开。** 它是七个仓库里唯一在 C1（MCP 原生出口）、C4（四层评测齐全且 API 化）、C6（零容器强制依赖）三条硬需求上同时不欠账的项目；Agentscope 作企业应用层零件库、ADK 作轨迹评测参照实现，三者同为 Apache-2.0，可以合法合并进同一个 fork。
Bisheng / Yuxi / openagent 功能更"开箱即用"，但它们的开箱即用建立在 Redis + Milvus/Weaviate + OpenFGA + 容器沙箱之上，把这套搬到 Windows 纯进程的代价（12–16 人周仅到"能跑"）已经超过从 Agno 补功能（23 人周含交付）的代价，且叠加了 AGPL/GPL 的合规风险。按 C9 的口径衡量"架构是否合理、是否方便二开"，它们输在架构假设而非功能清单。
