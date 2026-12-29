# 最终选型结论（v3）：以 C1–C9 为判据，含代码级量化证据

> 证据：7 个仓库 `.codegraph` 索引逐符号探查 + 扩展点/耦合/影响面量化 + LICENSE 与依赖核对。所有行号均为当前磁盘源码。

---

## 一、结论（先给答案）

### 选 **Yuxi** 做二开底座。

三条决定性理由：

1. **C2 是七者中唯一「模型级一等公民」实现**，而这是自己造最贵、最不该造的部分。
   `backend/yuxi/modules/extensions/plugins/cooperation/tools.py`：`create_session`(:18 派发→返回 `thread_id`+`input_id`)、`send_message`(:43 steer/follow_up)、`cancel_turn`(:55 精确取消某轮且保留副作用)、`wait`(:85 挂起等待 1–1800s，用 LangGraph `interrupt()` 释放执行名额)、`list_sessions`/`list_agents`(:60/:72)。配套持久化状态机（`agents/models/cooperation.py:32-37`）+ 深度/并发治理（`system/options.py:59,66`）。
   → 其余六家全是同步阻塞（adk `AgentTool` 源码里明写禁止与该工具并行调用；bisheng 只有 run 级取消；agentscope 只有 session 级广播取消；agno 需启用 Super Agent 才有 background run 三件套；openagent 无）。

2. **C3 唯一「内置完整链路 + 外接第三方 RAG 注册点」双达标**。
   内置：docling 解析 → `chunking/ragflow_like`（移植 RAGFlow 切分）→ Milvus → hybrid+rerank → **行级引用**（`knowledge/mcp/server.py:56,87` 保留文件 ID 与行号）。
   外接：`knowledge/factory.py:76-79` 注册 `MilvusKB / FeishuKB / DifyKB / NotionKB`，且 `DifyKB`（`implementations/dify.py:15`）是**现成的第三方 RAG 适配器**。
   → agno 有 `KnowledgeProtocol` 但无 Dify/RagFlow 连接器；bisheng/adk/agentscope/deepagents/openagent 全无外接。

3. **C9 的改造面被量化后很小，且「换服务端不换客户端」把两个最贵的替换降到零代码**（见第三节）。

### 备选：**agno**（当且仅当你自带前端团队）

agno 在 C1/C4/C6 上比 Yuxi 强一档：MCP Server 是原生一等公民（8 个工具含 `cancel_run`）、**C4 四层评测唯一齐备**、零中间件零容器（6.1% 基础设施耦合）。
但它**没有任何前端资产**（`os/app.py:4099` 只打印云端 `os.agno.com`），自建企业 UI ≈ 4–6 人月；且核心 59.8 万行 + 67.8 万行测试，全英文、仓库内无 docs（`docs/` 是外部 symlink）。

### 其余五家不作为底座

| 仓库 | 一句话 |
|---|---|
| bisheng | 容器是**执行引擎**（`src/runtime-manager` 159 文件/4.2 万行容器编排器 + code-runner + docker-socket-proxy），C9 下属换底座级；100 万行 alpha。放宽 Docker 时它最好。 |
| adk-python | 架构最干净（1.3% 耦合）+ C4 最强 + `to_mcp_server`，但**零平台面**（无 UI/用户/RBAC/知识库），选它=从零搭平台 6–9 人月。**借代码最佳**（Apache-2.0）。 |
| agentscope | `create_app()` 全依赖注入很漂亮，但 2.x **评测模块已被整体移除**、无 MCP Server、无子任务句柄。 |
| deepagents | 异步子 Agent 语义最完整的 **SDK**（`async_subagents.py:945/1145/1300/1403/1524`），无平台无 RAG。**作 Yuxi 的子 Agent 内核**（Yuxi 已依赖 `deepagents>=0.7.53`）。 |
| openagent | 无 CLI 无 MCP Server；评测只有用例 CRUD；文件解析硬绑腾讯云 COS（`cos_service.py:203-204` 明写本地文件存储已禁用）。 |

---

## 二、量化证据（本轮新测，用于回答 C9）

### 2.1 扩展点密度

| 仓库 | 源文件 | ABC/Protocol/abstractmethod | 工厂/注册/插件/钩子/适配器 | DI 文件 |
|---|---|---|---|---|
| adk-python | 851 | 74 | 48 | 34 |
| bisheng | 2815 | 99 | 40 | 199 |
| agentscope | 573 | 41 | 8 | 31 |
| agno | 1304 | 32 | 28 | 83 |
| Yuxi | 512 | 11 | 23 | 50 |

⚠️ 注意：ABC 数量对**框架/SDK**天然有利（它们必须抽象），对**产品**不利。Yuxi 只有 11 个，说明它靠「分层约定 + 文档」而不是「抽象基类」组织代码——这是产品型代码库的常态。

### 2.2 基础设施耦合泄漏率（业务层直接 import 中间件 SDK 的比例）

| 仓库 | 泄漏率 | 说明 |
|---|---|---|
| adk-python | **1.3%** | 最干净（SDK 必须可插拔） |
| agentscope | 4.0% | 很干净 |
| agno | 6.1% | 干净 |
| bisheng | 23.3% | SQLModel 落在 domain 层（其 DDD 方言） |
| Yuxi | **34.6%** | 最高，但集中在 `api/routers/*` 取 DB session（其文档化约定） |

⚠️ 结论修正：**Yuxi 不是架构最干净的**。但对本次改造无碍——因为**我需要的改动点与耦合热点不重叠**（见 2.3）。

### 2.3 关键：改动点的影响面（codegraph blast radius）

| 改动目标 | 符号 | 调用者数 | 结论 |
|---|---|---|---|
| 换向量库 | `KnowledgeExecutor` `knowledge/base.py:50` | **7** | 加子类即可 |
| 换向量库 | `MilvusKB` `implementations/milvus.py:268` | **9** | 同上 |
| 换向量库 | `KnowledgeBaseFactory` `factory.py:11` | **8** | 注册点唯一 |
| 换队列 | `get_arq_pool` `infrastructure/redis/queue.py:12` | **4** | 极便宜 |
| 换对象存储 | `get_minio_client` `infrastructure/minio/client.py:368` | **85** | ⚠️ **不能重写，必须换服务端** |

### 2.4 中间件调用点分布（决定「改客户端」还是「换服务端」）

| 组件 | 文件数 | 引用数 | 策略 |
|---|---|---|---|
| Milvus | 22 | 226 | **改**（新 KnowledgeExecutor + 图谱向量） |
| Langfuse | 11 | 153 | 换配置（自建/关闭） |
| Neo4j | 10 | 108 | 加 capability 开关后关闭 |
| ARQ | 12 | 68 | **换服务端**（保持 Redis 协议）→ 零代码 |
| MinIO | 14 | 66 | **换服务端**（S3 协议）→ 零代码 |
| Redis client | 14 | 64 | 同上，零代码 |

---

## 三、修正后的改造方案（关键技巧：换服务端，不换客户端）

### 阶段 0 · Windows 进程基线（~1 周，几乎零代码）

| 原组件 | 替代 | 许可 | 代码改动 |
|---|---|---|---|
| PostgreSQL 容器 | PostgreSQL 17 **Windows 原生服务** | PostgreSQL Lic | 0 |
| Redis 7.4 容器 | **Garnet**（微软，MIT，RESP 兼容，Windows 原生，需 .NET 8）或 Memurai（商业） | **MIT** | **0**（改连接串） |
| MinIO（AGPL）容器 | **SeaweedFS**（Apache-2.0，`weed.exe`，S3 兼容） | **Apache-2.0** | **0**（`minio` SDK 指向本地端点） |
| Neo4j 容器 | 新增 `YUXI_GRAPH_ENABLED` 开关后关闭图谱（照 `bootstrap/capabilities.py:6-11` 的现有写法） | — | ~10 行 |
| Langfuse 云 | 自建 Langfuse（MIT core）或关闭；**必须显式设 `LANGFUSE_BASE_URL`** | MIT | 0 |
| 进程托管 | WinSW 注册 api/worker 两个 Windows 服务 | Apache-2.0 | 0（新增 xml） |

> 这一阶段同时解决 C6（去容器）与 C7（去掉 AGPL/SSPL 风险），且**不改一行业务代码**——因为中间件都是「协议兼容、服务端可替」。

### 阶段 1 · 去 POSIX + 沙盒本地化（~3 周）

| 位置 | 问题 | 修法 |
|---|---|---|
| `extensions/skills/projection.py:6` | `import fcntl` | `portalocker` 或 `msvcrt.locking` 分支 |
| `infrastructure/filesystem.py:11`、`modules/workspace/{filesystem,paths,runtime_files,usage_changes}.py` | `O_DIRECTORY`/`O_NOFOLLOW` fd 边界 | Windows 分支：路径规范化 + `os.open` 校验替代 fd |
| `sandbox/managed_process_guest.py:81` | `os.setsid` | `CREATE_NEW_PROCESS_GROUP` + Job Object |
| `modules/sandbox/local/`（新增） | 只有 container/cube 两个后端 | 实现 `provider.py` 的 `ProcessSpec` 契约，照抄 `container/provider.py` |
| `knowledge/mcp/__init__.py` | 硬编码 `http://api:5050` | 读环境变量 + 同改 `test/unit/config/test_knowledge_deployment.py:27` |
| `sandbox_runner/settings.py:10` | 只允许 cube/container | 增加 `local` |

### 阶段 2 · 换向量库 + 补齐 C4（~5 周）

**换向量库**：新增 `modules/knowledge/implementations/pgvector.py`（或 qdrant.py），实现 `KnowledgeExecutor` 契约（解析/索引/检索/读取/投影清理），`factory.py` 注册；图谱向量库随 Neo4j 一起关。影响面仅 7+9+8 个调用者，**不需要碰 api 层**。

**补 C4 两层**（这是 Yuxi 相对 agno 唯一的实质性能力缺口）：
- 已有：`knowledge/evaluation/metrics.py` 的 `RetrievalMetrics`(recall/precision/f1@k) + `AnswerMetrics.judge_correctness` + 数据集自动生成。
- 新增 `trajectory.py`：从 Turn items（工具调用序列）+ Run timing 构造轨迹；指标 = 工具序列精确/顺序匹配、工具成功率、步数、无效调用率。
- 新增 `system_metrics.py`：`yuxi.usage` token + `Run.timing`(dispatch/first_token/total) + 成本，出基线对比。
- **直接照 agno `libs/agno/agno/eval/` 的四层抽象**（`search.py`/`accuracy.py`/`reliability.py`/`performance.py` + `metrics.py` 的 HitRate/Recall/Precision/MRR/Cost/p95），Apache-2.0 同许可可借鉴。
- 现有 `/evaluation` 路由加 `exec_type=agent`，复用已有异步评测作业。

### 阶段 3 · 补齐 C1（~3 周）

- **Python CLI（Typer）**：`yuxi serve|agent run|kb ingest/search|eval run|mcp serve`，替掉现有 Node CLI（`packages/yuxi-cli`，645 行 TS，只做 HTTP 壳，且违背 C8）。
- **MCP Server 扩容**：现有 `knowledge/mcp/server.py:44 KnowledgeMCP`（`mcp.server.lowlevel.Server`，5 个只读知识工具）+ `StreamableHTTPSessionManager` 已是标准实现；新增 `create_session`/`wait`/`read_thread`/`cancel_turn`/`run_eval`，复用 `cooperation/tools.py` 同源逻辑。**参照 agno `os/mcp.py` 的工具注册模式**（`run_agent`/`cancel_run`/`get_sessions`）。

### 工作量汇总

| 项 | 量 | 性质 | 风险 |
|---|---|---|---|
| 阶段0 中间件 Windows 化 | 0.3 人月 | 换服务端（零代码） | 低 |
| 阶段1 POSIX + 沙盒 | 0.8 人月 | 局部改 + 1 新实现 | 中（需 Windows 回归） |
| 阶段2 换向量库 | 0.6 人月 | 新增 1 实现（影响面 24 调用者） | 中 |
| 阶段2 C4 两层评测 | 1.0 人月 | 纯加法（有样板） | 低 |
| 阶段3 CLI + MCP 扩容 | 0.8 人月 | 纯加法 | 低 |
| **合计** | **≈3.5 人月**（2–3 人 8–10 周） | 不动状态机内核 | — |

**终态**：2 个 Python 进程（api/worker）+ PostgreSQL 17 + Garnet + SeaweedFS + pgvector + 本地 embedding 进程；**无 Docker、无 Redis、无 MinIO、无 Milvus、无 Neo4j**。

---

## 四、C1–C9 逐项对照（Yuxi vs agno）

| | 项 | Yuxi 现状 | 改造后 | agno 现状 |
|---|---|---|---|---|
| C1 | CLI + MCP | Node CLI（HTTP 壳）+ 知识库 MCP(5 工具) | ✅ Python CLI + 平台 MCP | Typer 运维 CLI + MCP 8 工具 ✅ |
| C2 | 派发/等待/读取/取消 | ✅ **模型级工具，含精确 cancel_turn** | ✅ | ⚠️ 需启用 Super Agent（`background_runs.py:638-656` 注册为工具） |
| C3 | 内置 RAG + 外接 | ✅ 全链路 + ✅ DifyKB | ✅ | ✅ Knowledge + ⚠️ 需自写 Dify 适配（`KnowledgeProtocol` 已就绪） |
| C4 | 四层评测 | ⚠️ 2/4（检索+答案） | ✅ 4/4 | ✅ **4/4 唯一齐备** |
| C5 | MCP 客户端 + Skill | ✅ 都有 + ✅ Plugin 注册表 | ✅ | ✅ MCP + ✅ Skill；⚠️ 无 Plugin |
| C6 | Windows 纯进程 | ❌ 容器 + 5 中间件 | ✅ 阶段0 后达标 | ✅ **零中间件** |
| C7 | 许可合规 | ⚠️ 本体 MIT，默认栈含 AGPL/GPL/SSPL | ✅ 阶段0 后干净 | ✅ Apache-2.0（须关默认遥测） |
| C8 | Python | ✅ 后端全 Python（CLI 是 TS） | ✅ | ✅ 全 Python |
| C9 | 可改造性 | ✅ 分层+文档+影响面小；⚠️ 耦合 34.6%、beta | — | ✅ 耦合 6.1%；❌ 无前端、59.8 万行、全英文 |

**唯一的硬取舍**：Yuxi 用「0.6 人月换向量库 + 1 人月补评测」换掉了「4–6 人月自建前端」。

---

## 五、落地技术栈（含许可）

| 层 | 选型 | 许可 | 备注 |
|---|---|---|---|
| 语言/包管理 | Python 3.12 + uv | MIT/Apache | Yuxi 要求 `>=3.12,<3.14` |
| API/服务 | FastAPI + uvicorn（api/worker 双进程） | MIT | 现有 |
| Agent 编排 | LangGraph 1.2 + deepagents 0.7 | MIT | 现有；子 Agent 用 deepagents 语义 |
| **向量库** | **pgvector**（首选，少一进程）→ Qdrant（>200 万 chunk） | PostgreSQL Lic / Apache-2.0 | 避开 Milvus（无 Windows）、Weaviate（需服务） |
| 关键词召回 | PG `tsvector` 或 jieba+BM25 | — | 保持 hybrid+RRF |
| Embedding/Rerank | bge-m3 + bge-reranker-v2（ONNXRuntime / Xinference / Ollama） | MIT/Apache | 不引入 TEI(Rust 服务) |
| 关系库 | PostgreSQL 17 Windows 原生 | PostgreSQL Lic | 业务+LangGraph checkpoint+队列一把梭 |
| **队列** | **Garnet**（MIT，RESP 兼容，Windows 原生）→ ARQ 零改动 | **MIT** | 备选 Memurai（商业）/ PG 队列（需改 14 文件） |
| **对象存储** | **SeaweedFS**（S3 兼容，Windows exe） | **Apache-2.0** | `minio` SDK 不改，只改端点 |
| 图数据库 | 关闭；需要时 Apache AGE(PG 扩展) | Apache-2.0 | 避开 Neo4j(GPL) |
| **MCP Server** | `mcp` SDK `lowlevel.Server`（现有） | MIT | 扩容即可 |
| **MCP Client** | `langchain-mcp-adapters`（现有） | MIT | stdio + streamable-http 都要支持 |
| **CLI** | Typer + Rich | MIT | 替 Node CLI |
| 沙盒 | 本地进程后端（Job Object）+ 可选 Windows Sandbox | — | 自研 ~200 行 |
| 评测-检索 | 现有 `RetrievalMetrics` | MIT | 已达标 |
| 评测-答案 | 现有 `judge_correctness` + RAGAS/DeepEval | MIT/Apache | 已达标 |
| 评测-轨迹 | 新增（照 agno `eval/reliability.py` + adk `eval_metrics.py`） | Apache-2.0 | C4 关键缺口 |
| 评测-系统指标 | OpenTelemetry + 自研汇总（token/延迟/成本） | Apache-2.0 | 数据已有 |
| 可观测 | OTel → 本地 Jaeger + Prometheus（单 exe）；Langfuse 自建或关闭 | Apache-2.0/MIT | 云 Langfuse 必须改 base_url |
| 进程托管 | WinSW | Apache-2.0 | 两个服务 |
| 前端 | 沿用 Yuxi Vue3（79k 行 / 221 文件） | MIT | 二开成本远低于自建 |
| 合规 | syft(SBOM) + scancode-toolkit(许可扫描) | Apache-2.0 | 交付前必跑 |

### 许可替换的真实边界（C7 要点）

- **自用（不对外交付）**：GPL(Neo4j)/RSAL+SSPL(Redis) 基本可用；**AGPL(MinIO) 最危险**——AGPL §13 对「通过网络提供服务的使用者」也要求源码可得，内网员工使用可能触发。
- **对外交付私有化产品**：GPL/AGPL **全部**触发源码义务 → 必须替换。
- 无论哪种，本方案的替换（Garnet/SeaweedFS/pgvector/关 Neo4j）成本极低，**没理由不换**。

---

## 六、选择决策树

```
Q1 你能不能接受「自建一个企业级前端」？
  ├─ 不能 / 不想（团队以 Python 后端为主）→ 选 Yuxi（本报告方案，3.5 人月）
  └─ 能（有 2+ 前端，或已有设计系统）
        └─ Q2 你的第一优先级是「C4 四层评测 + 原生 MCP 契约 + 零中间件」？
              ├─ 是 → 选 agno（+3~5 人月前端）
              └─ 否 → 仍选 Yuxi（生态与中文文档更省事）

Q3 有没有可能拿到「一台 Windows + Docker」或「一台 Linux」？
  └─ 有 → bisheng 是该场景下的最优（企业治理、RAG、MCP 最强），但需接受 100 万行 alpha 与改造成本
```

### Go / No-Go 门槛（建议先用 2 周做技术验证）

| 门槛 | 内容 | 不通过时的动作 |
|---|---|---|
| G1 | 纯 Windows（无 Docker）跑通 api/worker + PG + Garnet + SeaweedFS，能对话/入库/检索 | 检查 Python 依赖轮子（onnxruntime/rapidocr/docling-slim） |
| G2 | 新增 `local` 沙盒后端后，Agent 能执行命令/读写工作区 | 退回「禁用 execute 工具」的降级方案 |
| G3 | pgvector 实现跑通 hybrid 检索 + 行级引用 | 改用 Qdrant（多一进程但实现成熟） |
| G4 | 7 处 POSIX 改动后单测通过（含 Windows CI 子集） | 逐处回退为平台分支 |

若 G1 失败（核心轮子无 Windows 版），**立即切 agno**——agno 依赖更轻（无 docling/pymilvus/neo4j）。

---

## 七、风险登记

| 风险 | 影响 | 应对 |
|---|---|---|
| Yuxi `0.8.1.beta2`，schema 强校验只支持 v0.8.0→当前 | 升级需停机 | fork 长期分支，锁 v0.8.x，不追 beta3 |
| 单测锁死 `http://api:5050`（`test_knowledge_deployment.py:27`） | 改配置 CI 红 | 同步改测试 |
| 状态机复杂（Input→Receipt→Turn→Run/Attempt + 租约，`ARCHITECTURE.md:105-110`） | 改错则丢消息 | **只做加法与适配器，不碰状态机** |
| 云出口 | 合规 | 初始化脚本无条件要 `SILICONFLOW_API_KEY`（`deployment.md:39`）→ 改本地模型；云端 OCR 引擎默认关闭 |
| Python 依赖 Windows 轮子 | 装不上 | G1 门槛 2 周内验证：onnxruntime / rapidocr / docling-slim / pymupdf |
| 前端 Vue3 79k 行 | 改 UI 成本 | 优先只改主题/i18n/菜单，不动业务组件 |

---

## 八、下一步动作（建议顺序）

1. **第 1 周**：目标 Windows 机器 `uv sync`，起 PG + Garnet + SeaweedFS，跑通 uvicorn api + worker，执行一次知识库入库与检索（G1）。
2. **第 2 周**：`YUXI_GRAPH_ENABLED` 开关 + 关 Neo4j；`local` 沙盒 provider（G2）。
3. **第 3–5 周**：`pgvector` KnowledgeExecutor + 图谱向量关停（G3）。
4. **第 5–7 周**：C4 两层评测（照 agno eval 抽象）+ `/evaluation` 扩展。
5. **第 7–9 周**：Typer CLI + MCP 工具扩容（照 agno `os/mcp.py` 注册模式）。
6. **第 9–10 周**：SBOM + 许可扫描 + Windows CI + 交付文档（G4）。
