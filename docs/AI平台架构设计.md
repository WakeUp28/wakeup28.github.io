# AI Agent 平台软件架构设计

> 本地部署 · 无容器 · 无代码沙盒 · PostgreSQL + pgvector
>
> 文档定位：目标平台的架构设计说明，描述系统边界、模块职责、交互关系与技术选型。

---

## 目录

- [1. 概述](#1-概述)
- [2. 系统架构](#2-系统架构)
- [3. 模块设计](#3-模块设计)
- [4. 关键流程](#4-关键流程)
- [5. 数据设计](#5-数据设计)
- [6. 部署设计](#6-部署设计)
- [7. 技术选型](#7-技术选型)
- [8. 非功能设计](#8-非功能设计)
- [9. 架构决策记录](#9-架构决策记录)
- [10. 实施路线](#10-实施路线)

---

## 1. 概述

### 1.1 建设目标

建设一个可完全本地化部署的企业级 AI Agent 平台，为用户和外部系统提供统一的智能体调用能力。平台不依赖容器运行时，不提供代码执行沙盒，以受管工具作为 Agent 能力边界。

### 1.2 核心能力

| 编号 | 能力 | 说明 |
| --- | --- | --- |
| C1 | 对外接口 | 提供 CLI 与 MCP 两种调用形态，共享同一套 HTTP 契约；外部系统也可直接调用 HTTP / SSE |
| C2 | 多智能体协作 | 主 Agent 可将任务派发给子 Agent，并等待、读取、取消子任务 |
| C3 | RAG 知识库 | 内置基于 pgvector 的检索增强生成，同时支持直接外接第三方 RAG 服务 |
| C4 | 全系统评测 | 对检索、答案、Agent 轨迹与系统运行指标进行分层评测 |
| C5 | 扩展能力 | Agent 通过 MCP 协议调用外部 MCP 服务；加载 Skill 操作说明与 Plugin 能力包（两者都是可插拔的扩展） |
| C6 | 本地化部署 | 全部组件以系统进程运行，不依赖 Docker 或任何容器引擎 |

### 1.3 设计原则

1. **单一事实来源**：业务终态唯一由关系数据库持有，缓存与消息中间件只负责传递信号。
2. **提交与执行分离**：请求接收只保证持久化，执行异步进行，二者可独立扩缩与重启。
3. **能力可插拔**：检索实现、模型供应商、外部工具、评测评分器均通过接口注册。
4. **最小权限**：Agent 只能通过显式授权的工具产生副作用，不拥有通用命令执行能力。
5. **显式失败**：可选能力不可用时明确告知，不做静默降级或伪装成功。

### 1.4 范围与非目标

| 范围 | 非目标 |
| --- | --- |
| 单机或小规模多节点本地部署 | 跨地域高可用、多租户计费 |
| CLI / MCP / HTTP 三种接入 | 移动端原生应用 |
| 内置 RAG 与外接 RAG 统一接入 | 自研向量数据库、自研推理引擎 |
| 分层评测与回归门槛 | 模型训练与微调 |

### 1.5 系统边界

```mermaid
flowchart LR
    subgraph OUTSIDE["平台外部（不在部署范围内）"]
        direction TB
        O1["终端用户<br/>浏览器 · 命令行 · 编辑器"]
        O2["外部应用系统<br/>调用平台 API / MCP"]
        O3["模型供应商 API"]
        O4["外部 MCP 服务"]
        O5["外部 RAG 服务<br/>Dify · 飞书 · Notion · 自研"]
        O6["身份提供商 OIDC / LDAP"]
    end

    BOUNDARY["平台边界<br/>负责：接入 · 编排 · 智能体运行 · 知识检索 · 工具调用 · 权限 · 评测 · 审计<br/>不负责：模型推理本身 · 外部服务内部数据治理"]
    INSIDE["平台内部组件<br/>接口进程 · 执行进程 · 后台作业 · MCP 托管 · PostgreSQL + pgvector · Redis · 本地对象存储 · 文件目录"]

    O1 -->|HTTP / SSE| BOUNDARY
    O2 -->|HTTP / MCP| BOUNDARY
    BOUNDARY --> INSIDE
    INSIDE -->|模型调用| O3
    INSIDE -->|工具调用| O4
    INSIDE -->|检索| O5
    BOUNDARY <-->|登录 · 用户同步| O6

    classDef ext fill:#f2f3f5,stroke:#7b8794,color:#52606d
    classDef core fill:#fff3dd,stroke:#a86b12,color:#1f2933
    class O1,O2,O3,O4,O5,O6 ext
    class BOUNDARY,INSIDE core
```

平台负责：会话与任务编排、Agent 运行、知识检索、工具调用、权限、评测与审计。
平台不负责：模型推理本身（通过供应商 API 调用）、外部服务内部数据治理。

---

## 2. 系统架构

### 2.1 逻辑架构

> 图 1　逻辑架构（四层）。括号里的 `C1`–`C5` 对应 1.2 核心能力编号；节点第二行是它实际在干什么。

```mermaid
flowchart TB
    subgraph ACCESS["接入层 · 请求从哪个口进来"]
        direction LR
        CLI["命令行客户端<br/>C1 · 调 HTTP"]
        MCPC["MCP 客户端<br/>C1 · Claude / Cursor 等"]
        WEB["Web 工作台<br/>可选 · 调公共 API"]
        HTTP["HTTP 客户端<br/>任意语言"]
    end

    subgraph GATEWAY["服务层 · 接口与鉴权，只做入口"]
        direction LR
        PUB["业务调用 API<br/>C1 · 提交 · 取消 · 事件流 · 读结果"]
        ADM["管理配置 API<br/>C1 · 智能体目录 · 知识库 · 连接器 · 参数"]
        MCPS["MCP 服务端<br/>C1 · 把平台能力暴露成工具"]
        AUTH["身份鉴权<br/>JWT · API Key · OIDC · MCP OAuth"]
    end

    subgraph USECASE["用例层 · 普通后端代码，不是 Agent"]
        direction LR
        SVC["用例服务<br/>校验 · 事务落库 · 权限复核 · 提交后投递"]
        REPO["数据访问<br/>查询 · 可见性过滤"]
    end

    subgraph EXEC["执行层 · 后台进程，真正干活"]
        direction LR
        SCH["调度器<br/>领取就绪任务"]
        RUN["任务运行器<br/>租约 · 心跳 · 终态"]
        GRAPH["Agent 执行图<br/>有状态 · 检查点"]
        MW["中间件链<br/>授权 · 审批 · 工具"]
    end

    subgraph CAPS["能力模块 · 被执行层调用"]
        direction LR
        KBC["C3 知识库<br/>内置 pgvector + 外接只读"]
        COOP["C2 派发子 Agent<br/>独立会话 · 独立队列"]
        TOOLC["C5 外部 MCP · Skill · Plugin<br/>逐次授权 · 凭证加密"]
        EVC["C4 评测<br/>评估器 · 基线对比"]
    end

    subgraph DATA["数据层 · 唯一事实来源"]
        direction LR
        PG[("PostgreSQL<br/>业务 · 检查点 · pgvector")]
        REDIS[("Redis<br/>投递 · 事件 · 取消")]
        FS[("本地文件存储<br/>工作区 · 原件 · 产物")]
    end

    subgraph EXT["外部依赖 · 平台之外"]
        direction LR
        ERAG["外部 RAG 服务<br/>Dify · 飞书 · 自研"]
        EMCP["外部 MCP 服务<br/>SSE / Streamable HTTP"]
        LLM["模型供应商<br/>对话 · 嵌入 · 重排"]
        IDP["企业身份提供商"]
    end

    ACCESS --> GATEWAY
    PUB --> SVC
    ADM --> SVC
    MCPS --> SVC
    AUTH --> REPO
    SVC --> REPO
    SVC -->|提交后投递| REDIS
    REDIS --> SCH
    SVC --> SCH
    SCH --> RUN --> GRAPH --> MW
    MW --> CAPS
    REPO --> PG
    RUN --> PG
    GRAPH -->|检查点| PG
    KBC --> PG
    KBC --> FS
    COOP -->|子会话写库| PG
    COOP -->|子任务进队列| REDIS
    TOOLC -->|凭证 · 工具目录| PG
    EVC -->|数据集 · 结果| PG
    KBC -.-> ERAG
    TOOLC -.-> EMCP
    MW -.-> LLM
    AUTH -.-> IDP

    classDef access fill:#e9f2fc,stroke:#2f6fb0,color:#1f2933
    classDef gateway fill:#e4f5ea,stroke:#2b7a4b,color:#1f2933
    classDef execute fill:#f2e9fb,stroke:#6f3a9a,color:#1f2933
    classDef cap fill:#fff3dd,stroke:#a86b12,color:#1f2933
    classDef data fill:#fde8e8,stroke:#a83a3a,color:#1f2933
    classDef ext fill:#f2f3f5,stroke:#7b8794,color:#52606d
    class CLI,MCPC,WEB,HTTP access
    class PUB,ADM,MCPS,AUTH,SVC,REPO gateway
    class SCH,RUN,GRAPH,MW execute
    class KBC,COOP,TOOLC,EVC cap
    class PG,REDIS,FS data
    class ERAG,EMCP,LLM,IDP ext
```

**模块之间的固定流向（按编号读）**

| 序号 | 谁 → 谁 | 具体做什么 | 有状态吗 |
| --- | --- | --- | --- |
| ① | 接入层 → 服务层 | CLI 走 HTTP；MCP 客户端走 HTTP 或直接进 MCP 服务端；Web 只调公共 API | 无 |
| ② | 服务层 → 用例层 | 业务调用 API 走“提交/取消/读结果”，管理配置 API 走“目录增删改、参数下发” | 无 |
| ③ | 身份鉴权 | 解析 JWT / API Key / OIDC，得到调用方身份、终端用户身份、可用范围，交给用例层与数据访问 | 无 |
| ④ | 用例层 → 数据层 | 校验 → 在一个事务里写 Input、回执、附件引用 → 提交；可见性过滤在查询里完成 | **唯一事实落库** |
| ⑤ | 用例层 → Redis | **事务提交之后**才投递，失败由对账补偿，不在事务内发消息 | 信号 |
| ⑥ | Redis → 调度器 | 执行进程从队列领取任务，数据库行上的租约保证同一任务只被一个进程持有 | 信号 |
| ⑦ | 执行层内部 | 任务运行器 → Agent 图 → 中间件链；每次工具调用前复核权限，图执行状态写 PostgreSQL 检查点 | **检查点落库** |
| ⑧ | 执行层 → 能力模块 | 知识检索、派发子 Agent、外部 MCP、Skill 激活、评测作业都由能力模块完成，执行层只负责时机与边界 | 能力模块各自落库 |
| ⑨ | 能力模块 → 外部 | 外接 RAG、外部 MCP、模型供应商、企业身份全部出站；无沙盒，无任意命令执行 | 出站前复核身份 |

**这张图怎么对应核心能力**

| 能力 | 在这些节点上 | 一句话说明 |
| --- | --- | --- |
| C1 对外接口 | 接入层四个节点 + `业务调用 API` / `管理配置 API` / `MCP 服务端` | 三种调用形状共享一套 HTTP 契约；MCP 服务端只是协议适配，业务逻辑复用用例服务 |
| C2 多智能体协作 | 执行层 `Agent 执行图` → 能力模块 `派发子 Agent` → `Redis 队列` → 另一个执行进程 | 子 Agent 拥有独立会话、输入队列、轮次与历史，不继承父历史；与普通用户任务同一条调度路径 |
| C3 RAG 知识库 | 能力模块 `知识库` → `PostgreSQL（pgvector）` / `本地文件存储` → 外部 `RAG 服务` | 内置索引与业务数据同库同事务；外接 RAG 只读，结果统一成同一结构 |
| C4 全系统评测 | 能力模块 `评测` → `Redis` → 执行进程 → 公共 API | 评测执行器通过对外接口驱动真实链路，读回事件流与终态后评分为指标 |
| C5 扩展能力 | 能力模块 `外部 MCP · Skill · Plugin` → 外部 `MCP 服务` | 远程 MCP 仅支持 SSE / Streamable HTTP；本地 MCP 子进程由管理员配置命令，不接受模型输入 |
| C6 本地化部署 | 数据层三个组件都是本机进程或目录，执行层与接口层都由 systemd / launchd 守护 | 无容器：PostgreSQL（含 pgvector）、Redis、本地对象存储与文件目录直接装在本机，进程由系统服务管理器拉起 |

四层结构，依赖方向严格单向：

| 层 | 这一层管什么 | 对应核心能力 | 不应做的事 |
| --- | --- | --- | --- |
| 接入层 | 请求以哪种协议进来：CLI、MCP、HTTP、Web | C1 | 不包含业务判断 |
| 服务层 | 业务调用 API 管运行（会话、提交、事件流）；管理配置 API 管“有哪些东西可跑”（智能体、知识库、连接器、参数） | C1 | 不直接拼 SQL |
| 用例层 | 普通后端代码：校验输入、事务落库、权限复核，再把任务投给后台；本身不调模型 | — | 不做 Agent 决策 |
| 执行层 | 后台进程认领任务、租约独占、跑 Agent 图；**主 Agent 派发子 Agent 就发生在这里** | C2 | 不直接对外暴露接口 |
| 数据层 | 持久化、缓存、事件、文件 | C3 向量 | 不承担业务规则 |

**读图速查**：`C1` 出现在接入层与服务层，表示“怎么调进来”；`C2` 在执行层能力模块，表示“主 Agent 怎么拆任务”；`C3`–`C5` 在能力模块中，分别对应知识检索、评测、外部扩展；`C6` 不体现在这张逻辑图里，它约束的是第 6 章的部署方式。

### 2.2 进程架构

> 图 2　进程架构（部署到单机时实际运行哪些进程）。**注意**：图中的「用例服务」是接口进程里的普通后端代码（校验、事务落库、投递），不是 Agent，也不独立成进程；跑 Agent 的只有执行进程。

```mermaid
flowchart LR
    subgraph ACCESS_ZONE["接入区 · 请求从哪儿来"]
        direction TB
        USER["终端用户 / 外部系统<br/>浏览器 · CLI · 外部应用"]
        MCPC2["MCP 客户端<br/>任意 MCP Host"]
        PROXY["反向代理<br/>TLS 终结 · 限流"]
    end

    subgraph APP_ZONE["应用区 · systemd / launchd 守护，按角色分两类进程"]
        direction TB
        API1["接口进程 ①<br/>接请求 · 鉴权 · 落库 · 转发事件"]
        API2["接口进程 ②（可选）<br/>与 ① 完全相同，由代理分流"]
        WK1["执行进程 1<br/>领取任务 · 跑 Agent · 派发子 Agent · 后台作业"]
        WKN["执行进程 N<br/>与 1 相同，横向加进程即扩容"]
        MCPH["MCP 托管进程（可选）<br/>托管本地 stdio MCP 子进程"]
        INIT["初始化进程<br/>建表 · 迁移 · 预置数据，跑完即退"]
    end

    subgraph DATA_ZONE["数据区 · 状态都在这里"]
        direction TB
        PG[("PostgreSQL 16<br/>业务 · 检查点 · pgvector")]
        REDIS[("Redis 7<br/>任务队列 · 事件")]
        FSV[("本地文件卷<br/>/var/lib/data")]
        OBS["日志与链路追踪"]
        BK[("备份存储<br/>每日全量 + 增量")]
    end

    LLM["模型供应商"]
    ERAG["外部 RAG"]
    EMCP["外部 MCP"]
    IDP["身份提供商"]

    USER --> PROXY
    MCPC2 --> PROXY
    PROXY --> API1
    API1 --- API2
    API1 -->|托管子进程| MCPH
    INIT --> PG
    INIT -.-> BK

    API1 -->|写输入 · 读事件| PG
    API1 -->|提交后投递 · 发布事件| REDIS
    API1 -->|附件与草稿| FSV
    API1 -.-> IDP

    REDIS -->|领取任务| WK1
    REDIS -->|领取任务| WKN
    WK1 -->|租约 · 终态| PG
    WKN -->|租约 · 终态| PG
    WK1 --> FSV
    WK1 -.-> LLM
    WK1 -.-> ERAG
    WK1 -.-> EMCP
    APP_ZONE --> OBS

    classDef access fill:#e9f2fc,stroke:#2f6fb0,color:#1f2933
    classDef gateway fill:#e4f5ea,stroke:#2b7a4b,color:#1f2933
    classDef execute fill:#f2e9fb,stroke:#6f3a9a,color:#1f2933
    classDef data fill:#fde8e8,stroke:#a83a3a,color:#1f2933
    classDef ext fill:#f2f3f5,stroke:#7b8794,color:#52606d
    class USER,MCPC2,PROXY access
    class API1,API2,MCPH,INIT gateway
    class WK1,WKN execute
    class PG,REDIS,FSV,OBS,BK data
    class LLM,ERAG,EMCP,IDP ext
```

| 图上标识 | 进程 | 数量 | 职责 | 对应能力 | 无状态 |
| --- | --- | --- | --- | --- | --- |
| 接口进程 ①② | API 服务（`api`） | 1–2 | 对外接口、管理接口、MCP 服务端；只做接收与回读，不跑 Agent | C1 | 是 |
| 执行进程 1…N | 工作进程（`worker`） | 1–4 | 调度、Agent 执行、子 Agent 派发、后台作业、评测 | C2 / C3 / C4 / C5 | 是 |
| MCP 托管进程 | MCP Host | 1 | 托管本地 stdio MCP 子进程 | C5 | 是 |
| 初始化进程 | init / migrate | 1（一次性） | 建表、迁移、预置数据 | C6 | — |
| — | PostgreSQL | 1 | 业务数据、运行检查点、向量 | C3 | — |
| — | Redis | 1 | 任务队列、事件流、取消信号、缓存 | — | — |
| — | 本地文件存储 | — | 工作区、知识库原件、解析产物 | — | — |

两个“接口进程”是同一份程序的两个副本，不是两种服务：代理把请求分到任一都可以，因为状态在 PostgreSQL 与 Redis 里。同理，扩容时加的是执行进程，不是接口进程——瓶颈通常在 Agent 执行，不在接请求。

**两条路径不要混**：

| 路径 | 走向 | 失败时看到什么 |
| --- | --- | --- |
| 请求进来 | 终端 → 代理 → 接口进程 → PostgreSQL（写输入与回执）→ Redis（提交后投递） | 接口进程返回 4xx/5xx，**没有**落 Input |
| 执行完成 | Redis → 执行进程（领取）→ Agent 图 → PostgreSQL（租约、终态、检查点）→ Redis（发布事件）→ 接口进程 → SSE 推回终端 | 租约过期 → 任务记为失联失败，不静默接管；队列投递失败 → 任务保持待执行，由恢复扫描按原身份补投；客户端靠轮询终态兜底 |

`执行进程` 同时承担两类工作：会话执行（C2）与后台作业——知识入库（C3）、评测（C4）。两者都是“数据库登记 → 提交后投递 → 唯一所有权领取 → 心跳 → 终态”，因此都在执行进程里跑，不在接口进程里跑。

### 2.3 从接口到结果的一条完整链路

前面的逻辑架构与进程架构都是静态结构，下面这条链路把它们串起来，每一步都标出对应的核心能力。

```mermaid
flowchart TB
    U["终端用户 / 外部系统"] -->|"① 提交输入<br/>幂等键 · follow-up / steer"| API["接口进程<br/>鉴权 · 校验作用域"]
    API -->|"② 同一事务<br/>写 Input + 回执 + 附件引用"| PG[("PostgreSQL")]
    API -->|"③ 提交后投递"| R[("Redis 队列")]
    API -->|"④ 回 202 已接收"| U

    R -->|"⑤ 执行进程领取<br/>数据库行租约独占"| A["Agent 执行图<br/>中间件链 · 检查点写 PostgreSQL"]

    A -->|"C2 派发"| S["子 Agent<br/>独立会话 · 独立输入队列 · 不继承父历史"]
    S -->|"子任务终态写回 PostgreSQL"| PG
    A -->|"C3 检索"| K["知识库<br/>权限交集 → 内置 pgvector 或外接 RAG"]
    K --> PG
    A -->|"C5 工具"| X["工具调用<br/>逐次授权 · 高风险审批"]
    X -.-> EXT["外部 MCP / 模型供应商"]

    A -->|"⑥ 发布增量事件"| R
    A -->|"⑦ 终态与 result_run 归属"| PG
    R -->|"⑧ SSE 推送"| API
    PG -->|"⑨ 轮询兜底读终态"| API
    API -->|"⑩ 增量事件 / 最终结果"| U

    C4["C4 评测执行器<br/>独立后台作业<br/>不绕过对外接口"] -.->|"调公共 API：建会话 · 提交 · 等终态 · 读事件"| API

    classDef io fill:#e9f2fc,stroke:#2f6fb0,color:#1f2933
    classDef core fill:#fff3dd,stroke:#a86b12,color:#1f2933
    classDef cap fill:#e4f5ea,stroke:#2b7a4b,color:#1f2933
    classDef store fill:#fde8e8,stroke:#a83a3a,color:#1f2933
    classDef ext fill:#f2f3f5,stroke:#7b8794,color:#52606d
    class U,API io
    class A,X core
    class S,K,C4 cap
    class PG,R store
    class EXT ext
```

| 步骤 | 谁负责 | 约束 |
| --- | --- | --- |
| ①–③ | 接口进程 | 接收事务只保存事实；投递必须在提交之后，否则会执行到不存在的任务 |
| ④ | 接口进程 | 返回 202 而不是最终结果；客户端拿回执保幂等 |
| ⑤–⑦ | 执行进程 | 租约独占、心跳续租；结果只认最终归属任务，不从相邻任务猜 |
| ⑧–⑩ | 接口 + 数据区 | 事件可续传；缓存过期时从 PostgreSQL 快照恢复，不丢结果 |
| C2 / C3 / C5 | 执行进程内的能力模块 | 权限在服务端用例复核，前端隐藏不算授权 |
| C4 | 执行进程中的评测作业 | 与线上同一条链路，否则评测结果不能代表线上 |

### 2.4 部署架构

单机部署时全部组件位于同一主机；如需扩展，工作进程可横向增加，共享 PostgreSQL 与 Redis。向量检索与业务数据同居一个数据库实例，减少独立组件。备份、启动顺序与进程守护见第 6 章。

### 2.5 模块划分

```
ai-platform/
├── gateway/              接入：路由、认证、协议适配、响应装配
├── orchestration/        编排：会话、输入调度、任务运行、租约、协作
├── capabilities/         能力：知识库、工具集、外部 MCP、Skill、Plugin、模型
├── evaluation/           评测：数据集、执行器、评分器、基线
├── identity/             身份：用户、权限、凭据、企业登录
├── workspace/            文件：路径边界、工作目录、配额
├── jobs/                 后台任务：登记、领取、心跳、取消
├── platform/             横切：配置、观测、错误契约、启动装配
└── data/                 持久化：仓储、模型、迁移、数据库扩展
```

分层约束：`gateway` 只依赖 `orchestration` / `capabilities` 的公开用例；`orchestration` 与 `capabilities` 之间通过接口与事件协作；任何模块不得反向依赖 `gateway`。

---

## 3. 模块设计

### 3.1 接口模块（C1）

**职责**：为外部系统提供稳定的调用契约，统一认证与幂等语义。

| 子模块 | 说明 |
| --- | --- |
| 公共 API | 会话、输入提交、事件流、结果读取、附件 |
| 管理 API | 智能体目录、知识库、连接器、系统配置（需管理员） |
| MCP 服务端 | 标准 Model Context Protocol，支持流式 HTTP 传输 |
| CLI 客户端 | 跨平台命令行工具，封装公共 API |
| 身份认证 | JWT（Web）、API Key（外部）、OIDC（企业）、MCP OAuth |

**对外接口契约**

| 需求 | 设计 |
| --- | --- |
| 幂等 | 所有写操作携带幂等键；响应丢失时先查回执，再决定是否重放 |
| 异步 | 提交返回 202；结果通过事件流或轮询获取 |
| 断点续传 | 事件流支持事件 ID 续传；缓存过期时从数据库快照恢复 |
| 错误契约 | 统一 `{code, message}` 结构，领域错误与 HTTP 状态分离映射 |

**CLI 设计**

```
ai-platform remote add <name> <url>     管理远程端点
ai-platform login                       设备码登录
ai-platform chat                        交互式会话
ai-platform agent list|run              智能体目录与调用
ai-platform thread list|show|archive    会话管理
ai-platform kb list|query               知识库查询
ai-platform file upload|download        附件
```

实现要点：单一 HTTP 客户端出口统一处理鉴权头、超时与错误解析；事件流以异步迭代器暴露；所有写命令带幂等键。

**MCP 服务端工具面**

| 工具 | 语义 |
| --- | --- |
| 新建会话 | 可指定智能体；返回会话 ID |
| 提交消息 | 支持追加与打断两种模式；返回输入 ID |
| 读取结果 / 等待结束 | 按输入 ID 读取精确结果，或挂起等待任务结束 |
| 会话目录 | 列出会话与当前状态 |
| 取消轮次 | 只取消指定待执行输入，不影响其他会话 |
| 智能体目录 | 列出当前用户可运行的智能体 |
| 知识库检索 / 目录 | 检索片段，或列出可见知识库（`query_kb` / `list_kbs`） |

MCP 服务端只做协议与鉴权适配，业务逻辑复用服务层用例。

### 3.2 编排模块（C2）

**职责**：接收用户输入，调度并执行 Agent 任务，管理任务生命周期与多智能体协作。

```
 orchestration/
 ├── input/          输入接收：原始内容、回执、附件引用、配置冻结
 ├── scheduler/      就绪输入领取、优先级、轮次与任务创建
 ├── runner/         租约获取、心跳续租、上下文准备、图执行
 ├── lifecycle/      终态收敛、打断接管、结果归属
 ├── collaboration/  子 Agent 派发、等待、结果读取、取消
 └── runtime/        Agent 执行图、中间件链、检查点
```

**任务模型**

| 概念 | 含义 | 生命周期 |
| --- | --- | --- |
| 会话 Session | 长期对话容器 | 创建 → 活跃 → 归档 |
| 输入 Input | 一次提交的原始事实 | 接收 → 排队 → 消费 / 取消 |
| 回执 Receipt | 幂等接收凭证 | 与输入同生命周期 |
| 轮次 Turn | 一次“工作”范围 | 开始 → 运行 → 完成 / 失败 / 取消 |
| 任务 Run | 轮次内的一段执行 | 待执行 → 运行 → 终态 |

一个轮次可包含多个任务（如打断后接管、等待人工后恢复），结果以优先级最高、最终归属的那个任务为准。

**中间件链**（由主 Agent 每次运行依次经过）

```mermaid
flowchart TB
    IN["输入消息<br/>本轮用户输入 + 附件引用"] --> CTX["准备上下文<br/>冻结配置 · 工作目录 · 检查点恢复"]

    CTX --> PRE["进入模型调用前中间件"]

    subgraph PRE_CHAIN["模型调用前：决定这次能看见什么"]
        direction TB
        STEER["打断接管<br/>安全边界内并入新的用户消息"]
        FILES["文件工具<br/>工作区读写 · 列出 · 搜索"]
        SKILL["Skill<br/>注入操作说明，按需加载"]
        PLUGIN["Plugin<br/>激活能力包，开放专属工具"]
        MEM["记忆与摘要<br/>长上下文压缩 · 跨轮记忆"]
        MODELIN["模型输入适配<br/>多图兼容 · 降级规则"]
        AUTHZ["授权<br/>按当前调用者重读权限<br/>账号撤销即失败终止"]
    end

    PRE_CHAIN --> CALL["模型调用<br/>组织工具目录 · 注入系统提示"]
    CALL --> RETRY["网络重试<br/>可重试错误退避重放"]
    RETRY --> USAGE["令牌计量<br/>累计到本次任务"]
    USAGE --> DECIDE{"模型要求调用工具？"}

    DECIDE -- "是" --> TOOLRUN["工具执行<br/>错误守卫隔离异常 · 逐个工具重新鉴权"]
    TOOLRUN --> APPROVAL{"这个工具要产生<br/>不可撤回的副作用？"}
    APPROVAL -- "是" --> HUMAN["审批<br/>高风险工具等待人工确认<br/>等待期间只收 FIFO 输入"]
    APPROVAL -- "否 · 只读或可回滚" --> EXEC
    HUMAN -- "批准" --> EXEC
    HUMAN -- "拒绝" --> REJECT["以拒绝结果返回模型<br/>模型自行调整下一步"]
    EXEC["执行工具<br/>以当前用户身份调用 · 记录调用审计<br/>文件 / 知识库检索 / 外部 MCP / Skill 脚本 / 派发子 Agent"] --> MEDIA["工具结果媒体化<br/>图片、附件落盘并可引用"]
    REJECT --> PRE
    MEDIA --> PRE
    DECIDE -- "否 · 产出最终回答" --> OUT["输出<br/>写 Message · 绑定本次任务 · 落检查点"]

    classDef io fill:#e4f5ea,stroke:#2b7a4b,color:#1f2933
    classDef mw fill:#f2e9fb,stroke:#6f3a9a,color:#1f2933
    classDef core fill:#fff3dd,stroke:#a86b12,color:#1f2933
    classDef gate fill:#fde8e8,stroke:#a83a3a,color:#1f2933
    classDef tool fill:#e9f2fc,stroke:#2f6fb0,color:#1f2933
    class IN,OUT io
    class CTX,PRE,STEER,FILES,SKILL,PLUGIN,MEM,MODELIN,AUTHZ,RETRY,USAGE mw
    class CALL,EXEC core
    class APPROVAL,DECIDE,HUMAN,REJECT gate
    class TOOLRUN,MEDIA tool
```

**为什么是一个循环而不是一条直线**：Agent 的一次运行是“模型决定调工具 → 工具返回 → 再喂给模型”的循环，直到模型不再要求调工具才产出最终回答。中间件挂在循环的两个边界上——**模型调用前**刷新上下文与权限，**工具执行时**做隔离、媒体处理与副作用控制。

| 中间件 | 挂在哪 | 职责 | 不许做什么 |
| --- | --- | --- | --- |
| 准备上下文 | 循环之前 | 从检查点恢复、冻结本轮配置、确定工作目录 | 不读其他会话的检查点 |
| 打断接管 | 模型调用前 | 在安全边界内并入运行中提交的消息 | 不在工具执行中途打断 |
| 文件工具 | 模型调用前 | 工作区读写、列出、搜索，路径限定在用户根目录内 | 不跟随符号链接越界 |
| Skill | 模型调用前 | 注入操作说明，按需加载，只读 | Skill 不携带状态或依赖 |
| Plugin | 模型调用前 | 模型激活后开放专属工具与 MCP | 不由用户传入代码路径 |
| 记忆与摘要 | 模型调用前 | 压缩长上下文，保留可追溯的摘要 | 不覆盖原始消息 |
| 模型输入适配 | 模型调用前 | 图片数量等不兼容输入的显式降级 | 不静默丢附件 |
| 授权 | 模型调用前 + 工具执行时 | **每次**都以当前调用者身份重读权限 | 不信任上一轮缓存的身份 |
| 审批 | 工具执行前 | 高风险工具等待人工确认 | 不代替用户批准 |
| 模型调用 / 网络重试 / 令牌计量 | 循环中 | 组织请求、退避重试、计量用量 | 重试不重复产生副作用 |
| 工具执行 / 错误守卫 / 媒体化 | 循环中 | 执行工具、隔离异常、落盘媒体 | 异常不得吞掉取消信号 |

C5 在这个图中落在 **Skill、Plugin、工具执行** 三处；C2 落在 **工具执行 → 派发子 Agent**；C3 落在 **工具执行 → 知识库检索**。

**派发模型（主 → 子，能力 C2）**

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户
    participant P as 主 Agent（会话 A，执行进程 1）
    participant S as 协作服务<br/>（权限 · 建子会话 · 接受输入）
    participant Q as Redis 队列
    participant C as 子 Agent（会话 B，执行进程 2）
    participant DB as PostgreSQL

    U->>P: 提出复合任务（一次输入）
    P->>S: 创建子会话（名称 · 任务描述 · 目标智能体 · 本次调用 ID）
    S->>DB: 复核调用者可运行目标智能体 · 锁项目 · 校验协作深度
    S->>DB: 创建子会话（独立 thread_id · 父会话 · 树根 · 路径）
    Note over S,DB: 子会话 ID 由「父轮次 + 工具调用 ID」确定性生成<br/>同一工具调用重放不会新建会话
    S->>DB: 按普通输入受理：同一事务写 Input + 回执
    S->>Q: 提交后投递子输入
    S-->>P: 子会话 ID · 树内路径 · 输入 ID

    Q->>C: 子任务被另一执行进程领取
    C->>DB: 创建子轮次与任务 · 取租约 · 心跳
    Note over C: 独立上下文，不继承父历史；共享项目工作目录与容量配额

    P->>S: 等待输入（输入 ID 列表 · 超时）
    Note over P: 主任务挂起，释放执行名额
    C->>DB: 子任务终态与输出（绑定子轮次）
    S-->>P: 结束通知（状态 · 是否超时）

    P->>S: 读取结果（输入 ID）
    S->>DB: 读子轮次最终归属任务的输出
    S-->>P: 状态 · 输出 · 错误

    opt 继续派发
        P->>S: 创建子会话（另一名称 / 另一智能体）
    end
    opt 用户停止整棵树
        U->>S: 树控制事件：停止
        S->>DB: 标记树已停止（与输入受理同一会话行锁串行）
        S->>C: 取消在途子轮次；后续迟到提交被拒绝
    end
    P-->>U: 汇总各子任务结果
```

| 约束 | 说明 |
| --- | --- |
| 隔离 | 子 Agent 拥有独立会话、输入队列、轮次、任务与历史，不继承父历史 |
| 共享 | 同一项目工作目录、容量配额、平台配置；执行名额以任务树为单位领取，等待期间不占用 |
| 权限 | 建子会话时与执行中均复核：调用者能否运行目标智能体、项目是否仍可访问 |
| 幂等 | 子会话 ID 由父轮次与工具调用 ID 确定性生成；同一调用重放不能更换名称、模式或目标智能体 |
| 失败语义 | 父任务失败不影响已派发的子任务；只有“停止整棵树”才取消在途子轮次，并拒绝迟到提交 |
| 深度 | 协作路径深度受平台配置上限约束，超限显式报错，不静默降级 |

### 3.3 知识库模块（C3）

**职责**：提供内置检索增强生成能力，并统一接入外部 RAG 服务（能力 C3）。

```mermaid
flowchart TB
    subgraph ENTRY["三个入口（同一套权限与结果口径）"]
        direction LR
        E1["Agent 工具<br/>检索 · 打开文件 · 列知识库"]
        E2["公共 API / CLI<br/>上传 · 检索 · 打开文档"]
        E3["知识库 MCP 服务端<br/>列知识库 · 检索 · 查找/打开文档"]
    end

    SVC["知识库服务<br/>① 计算可见知识库<br/>② 与本次会话选择求交集<br/>③ 执行器调用后复核权限"]
    E1 --> SVC
    E2 --> SVC
    E3 --> SVC
    SVC -->|按知识库类型装配执行器| FAC["执行器工厂<br/>内置类型 / 外接连接器 / 外部 MCP"]

    subgraph WRITE["写入链路（仅内置类型，后台作业执行）"]
        direction TB
        WR1["上传文件<br/>校验 · 哈希去重"] --> WR2["原件存储<br/>对象存储 · 路径在边界内校验"]
        WR2 --> WR3["解析<br/>解析器按需加载"]
        WR3 --> WR4["分块<br/>固定窗口 / 语义切分"]
        WR4 --> WR5["向量化<br/>嵌入模型批量调用"]
        WR5 --> WR6["写入 pgvector<br/>chunks 表 · embedding 列 + HNSW 索引"]
        WR4 --> WT1["生成全文索引列<br/>tsvector · 按分词字典切分"]
        WT1 --> WT2["写入 GIN 索引<br/>关键词召回落点 · 不单独建表"]
        WR6 --> WR7["知识库状态置为就绪<br/>失败可重试 · 进度可查"]
        WT2 --> WR7
    end

    subgraph CONN["外接连接器（只读）"]
        direction TB
        RD1["读取连接器配置<br/>参数加密存储 · 解密后使用"] --> RD2["调用第三方检索 API<br/>超时 · 限流 · 错误映射"]
        RD2 --> RD3["结果规范化"]
    end

    subgraph XMCP["外部 MCP（只读）"]
        direction TB
        MC1["外部 MCP 检索工具<br/>仅 sse / streamable_http"] --> MC2["MCP 调用<br/>鉴权沿用扩展配置"]
    end

    subgraph READ["内置读取链路（查询时执行）"]
        direction TB
        QM{"检索模式"}
        QM -->|向量| Q1["查询向量化<br/>与写入同一嵌入模型"]
        Q1 --> Q2["pgvector 相似度检索<br/>HNSW 近邻 · 按可见知识库过滤"]
        QM -->|关键词| Q4["关键词改写<br/>必须词 / 排除词 / 完整短语"]
        Q4 --> Q5["全文索引检索<br/>tsvector 匹配 · GIN 扫描 · 同一过滤条件"]
        Q2 --> Q6["两路排名融合<br/>RRF 或加权 · 应用层执行"]
        Q5 --> Q6
        QM -->|纯向量 / 纯关键词| Q3["重排<br/>可选重排模型 · 截断到 TopK"]
        Q6 --> Q3
    end

    FAC -->|内置类型写入| WR1
    FAC -->|内置类型读取| QM
    FAC -->|外接类型| RD1
    FAC -->|外部 MCP| MC1
    WR6 -.->|召回时读取| Q2
    WT2 -.->|召回时读取| Q5

    RD3 --> OUT["统一检索结果<br/>片段 ID · 知识库 ID · 文件 ID<br/>内容 · 元数据 {来源, 分数}"]
    Q3 --> OUT
    MC2 --> OUT
    WR3 -.->|解析后的正文| Q1DOC["打开文档<br/>本地读 Markdown 行窗口<br/>连接器查能力位后读正文"]
    Q1DOC -.-> BACK
    OUT --> BACK["回到调用方<br/>Agent 生成引用 / API 返回 / 前端展示"]

    subgraph EXT["外部 RAG 服务"]
        direction LR
        X1["Dify 数据集"]
        X2["飞书知识库"]
        X3["Notion 页面"]
        X4["自研检索服务"]
    end
    RD2 -.-> EXT
    MC2 -.-> EXT

    classDef entry fill:#e9f2fc,stroke:#2f6fb0,color:#1f2933
    classDef core fill:#fff3dd,stroke:#a86b12,color:#1f2933
    classDef store fill:#fde8e8,stroke:#a83a3a,color:#1f2933
    classDef conn fill:#f2e9fb,stroke:#6f3a9a,color:#1f2933
    classDef ext fill:#f2f3f5,stroke:#7b8794,color:#52606d
    class E1,E2,E3 entry
    class SVC,FAC,WR1,WR2,WR3,WR4,WR5,WR7,WT1,QM,Q1,Q2,Q4,Q5,Q6,Q3,OUT,BACK core
    class WR6,WT2 store
    class RD1,RD2,RD3,MC1,MC2 conn
    class X1,X2,X3,X4 ext
```

读图要点：

- **一条主线**：入口 → 可见性交集 → 按类型装配执行器 → 写入或读取 → 统一结果。三类来源（内置 pgvector、外接连接器、外部 MCP）只替换执行器，入口、权限和结果口径不变。
- **写与读的分工**：只有内置类型能写入；外接连接器和外部 MCP 一律只读，写入调用显式拒绝，不允许“看起来成功”。
- **一次写入、两个索引**：分块落 pgvector 向量列，同一事务内生成全文索引列并写入 GIN；两种索引共用同一可见性过滤条件，不会出现关键词命中但无权限的片段。
- **检索模式在入口分流**：向量、关键词、混合三种模式只改变读取路径；混合模式两路各自召回到融合节点，由应用层按排名融合，再统一重排截断，结果结构不变。
- **权限不是一次性的**：入口先算可见集合，执行后再复核一次，防止知识库在两次查询之间被撤权。
- **外部 RAG 两种接法**：服务提供检索 API 时走连接器并做结果映射；以 MCP 暴露检索时直接走 MCP 调用，复用扩展的鉴权与工具发现。
- **打开文档不只是检索**：内置类型先读解析出的 Markdown 再按行窗口返回；连接器按能力位决定是否支持，不支持时显式报错而不是返回空内容。


**执行器接口**（所有知识库类型实现同一组方法，能力不足处显式拒绝）

| 方法 | 语义 | 内置 pgvector | 外接连接器 | 外部 MCP |
| --- | --- | --- | --- | --- |
| 解析文件 | 文件转结构化文本 | 实现 | 显式拒绝 | 不支持 |
| 建立索引 | 分块、向量化、写入 | 实现 | 显式拒绝 | 不支持 |
| 检索 | 返回命中片段 | 实现 | 实现 | 由外部工具承担 |
| 打开文档 | 打开文件与指定行范围 | 实现 | 能力位声明：仅支持检索的连接器显式报“不支持文档查看” | 不支持 |
| 清理资源 | 释放文件产物与服务端资源 | 实现 | 按需（随文件生命周期） | — |
| 能力声明 | 是否需要嵌入模型、是否支持文档管理、是否支持文档阅读 | 需要嵌入模型 · 支持 | 不需要嵌入模型 · 只读 | 由外部工具决定 |

**外接 RAG 的两种方式**

| 方式 | 适用场景 | 优点 | 约束 |
| --- | --- | --- | --- |
| 连接器 | 第三方服务提供检索 API | 结果结构可完全规范化 | 需按服务适配认证与参数；只读 |
| 外部 MCP | 第三方以 MCP 暴露检索 | 零适配，复用 MCP 鉴权 | 工具语义由外部决定；只读 |

两种方式都必须输出统一检索结果：`{ 片段 ID, 知识库 ID, 文件 ID, 内容, 元数据 {来源, 分数} }`，保证 Agent 引用、前端展示与评测口径一致。

**内置 RAG 处理流水线约束**


**与既有工程对接的迁移约束**

若以存量为起点改造，须按以下顺序完成向量后端统一，任何一步不满足都要显式失败而不是回落到双后端：

| 步骤 | 内容 | 验收 |
| --- | --- | --- |
| 1 | 删除独立向量库后端及其部署件（服务、SDK 依赖、容量与备份配置），知识库执行器只保留 pgvector 实现 | 代码与部署清单中不再出现第二套向量存储 |
| 2 | 存量分块一次性迁移：带代次字段重嵌入写入 `chunks`，新旧数据并存期间只读旧后端 | 迁移前后同一评测集召回结果可比 |
| 3 | 关键词检索对齐：BM25 全文检索改为 PostgreSQL 全文索引（`tsvector` + GIN），不为 BM25 单独建表；混合检索在应用层按向量与关键词两路排名融合（RRF 或加权），不用数据库私有的融合算子 | 向量 / 关键词 / 混合三种检索模式与参数语义在迁移前后一致 |
| 4 | 图谱向量侧同库化（若启用图谱）：实体与三元组向量写入同一 `vector` 扩展，图关系仍由关系表承载 | 图检索召回与迁移前无显著差异 |
| 5 | 删除旧回退开关与兼容分支 | 配置中不存在“选择向量后端”的选项 |

| 环节 | 约束 |
| --- | --- |
| 上传 | 校验类型与大小，按内容哈希去重；原件路径在文件边界内校验 |
| 解析 | 解析器按需加载，解析失败保留原件，状态可重试 |
| 分块与嵌入 | 分块大小与嵌入模型可替换；配置变更只影响新写入，不改已有分块 |
| 索引 | 写入与建索引在后台作业中执行，进度可查，worker 崩溃后可被重新领取 |
| 检索 | 查询与写入使用同一嵌入模型；按调用者可见知识库过滤后再做近邻 |
| 检索模式 | 向量 / 关键词（BM25 口径）/ 混合三种；混合模式把两路排名在应用层融合后再重排，单路失败时显式降级并记录 |

### 3.4 评测模块（C4）

**职责**：对检索质量、答案质量、Agent 任务完成度与系统运行指标进行分层评测，并支持版本间回归比较（能力 C4）。

```mermaid
flowchart TB
    subgraph PREP["一、准备数据集"]
        direction LR
        P1["上传题库<br/>问题 + 标准答案 + 标准片段 ID"] --> P2["自动生成题库<br/>后台作业：解析文档 → 模型出题 → 人工抽检"]
        P1 --> P3[("数据集版本<br/>不可变 · 可追溯")]
        P2 --> P3
    end

    P3 --> START["二、发起评测<br/>选择数据集版本 · 被测对象 · 评测层级"]

    subgraph LEVELS["三、分层执行（每层独立开关）"]
        direction TB
        L1["L1 检索评测<br/>按题库逐条调用知识库检索<br/>对比命中片段与标准片段"]
        L2["L2 答案评测<br/>端到端提问，比对答案与标准答案"]
        L3["L3 轨迹评测<br/>经公共 API 创建会话 → 提交 → 等终态<br/>读取该任务的输出与工具调用序列"]
        L4["L4 系统评测<br/>压测或线上回放，采集运行指标"]
    end

    START --> L1
    START --> L2
    START --> L3
    START --> L4

    L1 --> M1["数值计算<br/>Recall@K · Precision@K<br/>F1@K · MRR"]
    L4 --> M1
    L2 --> M2["模型判定打分<br/>正确性 · 忠实度 · 引用命中<br/>输出分数 + 理由"]
    L3 --> M3["规则判定 + 模型判定<br/>任务成功 · 工具调用准确<br/>步数 · 耗时 · Token"]
    M2 --> H1["可选人工复核<br/>抽样标注覆盖模型判定"]
    H1 --> M2OUT["最终分数 + 理由"]

    M1 --> ITEM[("逐条结果落库<br/>样本 · 输出 · 分数 · 理由 · 失败原因")]
    M2OUT --> ITEM
    M3 --> ITEM
    ITEM --> RUN[("评测批次汇总<br/>版本 · 被测对象 · 指标均值")]
    RUN --> CMP{"与基线批次对比<br/>是否超过回归阈值？"}
    CMP -->|未超过| PASS["通过 · 出评测报告"]
    CMP -->|超过| BLOCK["阻断 · 输出差异样本清单"]

    subgraph DUT["被测对象（同一套评测入口）"]
        direction LR
        D1["知识库检索"]
        D2["智能体答案"]
        D3["完整 Agent 任务"]
        D4["整条运行链路"]
    end
    L1 -.-> D1
    L2 -.-> D2
    L3 -.-> D3
    L4 -.-> D4

    classDef prep fill:#e9f2fc,stroke:#2f6fb0,color:#1f2933
    classDef lane fill:#f2e9fb,stroke:#6f3a9a,color:#1f2933
    classDef exec fill:#fff3dd,stroke:#a86b12,color:#1f2933
    classDef store fill:#fde8e8,stroke:#a83a3a,color:#1f2933
    classDef out fill:#e4f5ea,stroke:#2b7a4b,color:#1f2933
    classDef gate fill:#fde8e8,stroke:#a83a3a,color:#1f2933
    classDef dut fill:#f2f3f5,stroke:#7b8794,color:#52606d
    class P1,P2,START prep
    class L1,L2,L3,L4 lane
    class M1,M2,M3,H1,M2OUT exec
    class P3,ITEM,RUN store
    class PASS out
    class CMP,BLOCK gate
    class D1,D2,D3,D4 dut
```

读图要点：

- **左边准备，中间执行，右边判定，底部对比**。四条虚线说明每层评测分别在测什么：检索、答案、完整任务、系统链路。
- **L1、L2 直接测检索，L3 才走 Agent 全链路**：L1、L2 在评测作业里直接调用知识库检索接口，答案缺失且配置了答案模型时才基于检索片段生成；L3 的评测方扮演普通调用者，经公共 API 建会话、提交、等终态，再从数据库和事件里读输出，不调用内部函数、不模拟执行。
- **模型判定必须留痕**：每条样本保存分数与理由，人工复核样本可覆盖模型判定，结果可重放、可审计。
- **回归不是看单次分数**：每次评测成批落库，与基线批次逐指标比较，超过阈值才阻断。

| 层级 | 被测对象 | 指标 |
| --- | --- | --- |
| L1 检索 | 分块召回 | Recall@K、Precision@K、F1@K、MRR |
| L2 答案 | 端到端回答 | 正确性、忠实度、引用命中率 |
| L3 轨迹 | Agent 完整任务 | 任务成功率、工具调用准确率、步数、耗时、Token、人工介入次数 |
| L4 系统 | 运行链路 | 吞吐、P95 时延、失败率、任务失联率 |

**执行机制**

| 要点 | 说明 |
| --- | --- |
| 作业化执行 | 评测以后台作业提交（类型 `rag_evaluation` 与 `dataset_generation`），登记处理器版本；执行方唯一领取、定期心跳、可取消 |
| 真实链路 | Agent 评测通过公共 API 创建会话、提交、等待终态、读取结果，不模拟执行 |
| 评分器接口 | `evaluate(样本, 轨迹) → {分数, 理由}`；规则、模型判定、人工标注统一实现 |
| 数据集版本 | 数据集不可变版本化，评测结果关联版本 |
| 回归门槛 | 与基线对比，超过阈值波动时阻断发布 |
| 成本控制 | 分层采样、并发上限、缓存重复样本 |
| 失效样本处理 | 标准片段在重新入库后失效（代次变更或已删除）的题目不计入检索指标，逐条标注告警，避免以 0 分混入均值 |
| 评测落点 | 检索与答案评测直接调用知识库检索接口，在评测作业内完成，不经过 Agent 运行时；轨迹与系统层才交给公共 API 与被测链路 |

### 3.5 扩展模块（C5）

**职责**：为 Agent 提供可插拔的外部工具与操作知识（能力 C5）。

| 能力 | 形态 | 授权边界 |
| --- | --- | --- |
| 工具 Tool | 单次调用，结构化参数 | 按工具逐项授权 |
| Skill | 纯操作说明文档，无依赖与状态 | 随智能体配置授权，运行时就绪 |
| Plugin | 部署期注册的能力包：入口说明 + 专属工具 / MCP | 模型激活后开放，激活状态由平台持有 |
| 远程 MCP | 流式 HTTP / SSE | 每次出站复核用户身份与连接状态 |
| 本地 MCP | stdio 子进程 | 仅管理员配置命令；不接受用户或模型输入 |

**MCP 接入方式**

| 认证要求 | 配置方（管理员） | 使用方 |
| --- | --- | --- |
| 无认证 | 无需配置 | — |
| 个人 Bearer / API Key | 指定请求头 | 用户填写自己的密钥 |
| OAuth | 注册客户端或启用动态注册 | 用户完成授权 |
| 共享凭据 | 配置共享请求头 | 无 |

凭证加密存储，轮换与断开串行化，旧授权不能恢复。

**地址与传输约束**：远程连接只接受 `sse` 与 `streamable_http` 两种传输，带 `command`/`args`/`env` 进程字段的配置在入口直接拒绝；连接地址必须是 HTTP/HTTPS 且不含账号密码与片段，携带凭据的认证连接强制 HTTPS。只有隔离环境在显式开关下允许明文 HTTP，特殊内网部署由管理员登记完整来源白名单，OAuth 回调地址始终要求 HTTPS。

### 3.6 文件与工作区模块

**职责**：作为 Agent 访问用户文件的唯一边界。

- Agent 只能通过受管文件工具访问当前项目工作目录与已授权的只读 Skill 目录。
- 路径解析禁止跟随符号链接；所有操作以用户身份为根进行校验。
- 工作目录支持三种形态：平台托管、绑定既有目录、只读共享。
- 磁盘用量按用户统计，达到软配额时拒绝上传，并保留排队输入。

### 3.7 后台任务模块

| 任务类型 | 来源 | 典型作业 |
| --- | --- | --- |
| Agent 生命周期 | 用户提交、定时任务 | 会话执行 |
| 后台作业 | 知识库、评测、图谱 | 解析、索引、检索评测、轨迹评测 |

后台作业采用“登记 → 提交 → 领取 → 心跳 → 终态”模式：业务事务中登记作业，提交后投递；执行方以唯一所有权领取，超时失联形成可观察失败。作业定义包含类型、处理器版本与载荷，处理器版本用于灰度与回滚。

### 3.8 身份与权限模块

| 角色 | 典型权限 |
| --- | --- |
| 平台管理员 | 系统配置、智能体与连接器目录、全部知识库 |
| 知识库管理员 | 知识库创建、成员与授权 |
| 普通用户 | 运行被授权智能体、使用被授权知识库与连接器、管理个人凭证 |
| 外部应用 | 以 API Key 所属身份运行，可绑定终端用户标识 |

权限最终在服务端用例与数据访问层执行；前端界面隐藏仅用于体验。

---

## 4. 关键流程

### 4.1 会话任务执行

```mermaid
sequenceDiagram
    autonumber
    participant C as 调用方<br/>（CLI · Web · MCP 客户端 · 外部应用）
    participant A as 接口进程<br/>（无状态，多副本）
    participant P as PostgreSQL<br/>（输入 · 轮次 · 任务 · 检查点）
    participant R as Redis<br/>（任务队列 · 事件流 · 取消信号）
    participant W as 执行进程<br/>（Agent 图运行）

    rect rgb(233, 242, 252)
    Note over C,W: 一、接收（只落库，不执行）
    C->>A: 提交输入（幂等键 · 消息模式：普通 / 引导 / 取消）
    A->>P: 锁住该会话行，校验能否发言 + 幂等键是否已收过
    A->>P: 写输入（原始消息）+ 回执 + 附件引用，同一事务提交
    A-->>C: 202 已接收（含会话 ID · 输入 ID · 幂等回执）
    end

    rect rgb(255, 243, 221)
    Note over A,R: 二、调度（事务提交后才投递）
    A->>P: 按 FIFO 领取该会话就绪的输入（引导输入优先）
    A->>P: 同一事务原子创建 轮次 + 待执行任务 + 正式消息
    A->>R: 投递任务（此时事务已提交，不存在“投递了但库里没有”）
    Note over A,P: 投递失败不回滚：任务保持待执行<br/>恢复扫描按原身份补投，不会重复建轮次
    end

    rect rgb(242, 233, 251)
    Note over R,W: 三、执行（租约独占，崩溃可观察）
    R->>W: 投递任务
    W->>P: 以唯一所有权领取任务，写入执行者与租约到期时间
    W->>P: 复核：输入存在 · 执行用户权限 · 工作区 · 知识库与连接器
    loop 执行期间
        W->>P: 心跳续租
        W->>W: 运行 Agent 图（中间件链 · 模型调用 · 工具调用 · 子 Agent 派发）
        W->>R: 发布增量事件（文本 · 工具 · 状态）
        W->>P: 写入检查点
    end
    alt 正常结束
        W->>P: 同一事务提交：任务终态 + 轮次终态 + 轮次指向该任务（result_run_id）
        W->>R: 发布终态事件
    else 取消请求
        A->>R: 写入取消信号
        W->>R: 读取到取消信号
        W->>P: 任务与轮次置为已取消
    else 进程崩溃 / 心跳超时
        P-->>P: 租约过期
        Note over P: 由租约回收流程标记为失联失败（可观察结局），<br/>不静默接管，也不从相邻任务猜结果
    end
    end

    rect rgb(228, 245, 234)
    Note over C,A: 四、读取结果（两条路，事实唯一）
    par 实时推送
        C->>A: 订阅事件流（携带续传 ID）
        A->>R: 从续传位置读事件
        A-->>C: SSE 增量事件
    and 兜底查询
        C->>A: 查询轮次结果
        A->>P: 读取轮次 → result_run_id → 该任务的输出 · 状态 · 错误
        A-->>C: 结果快照
    end
    end
```

读图要点：

- **四段边界清楚**：接收只落库；调度事务提交后才投递；执行靠租约独占；读取只认 `result_run_id` 指向的那个任务。
- **接口进程不执行 Agent**：它可以调度（领取输入、创建轮次与任务），但 Agent 图只在执行进程里跑，接口进程崩了不丢任务。
- **崩溃有结局**：租约过期由回收流程标记失联失败，不会出现“一直运行中”的任务。
- **投递可补**：队列投递失败只让任务停在待执行，恢复扫描按“任务仍是该轮次当前任务”复核后补投，不会因重投产生第二个轮次。

### 4.2 多智能体协作

```mermaid
flowchart TB
    subgraph PARENT["主 Agent 所在会话 A（执行进程 1）"]
        direction TB
        M1["模型决定派发<br/>调用工具：创建子会话 + 提交任务"] --> M2{"派发前复核<br/>调用者能否运行目标智能体<br/>项目是否仍可访问"}
        M2 -->|不允许| M2X["工具返回明确错误<br/>主 Agent 继续自己的任务"]
        M2 -->|允许| M3["协作服务创建子会话<br/>子会话 ID 由 父轮次 + 调用 ID 确定性生成<br/>记录父子关系与协作深度"]
        M3 --> M4{"深度是否超上限？"}
        M4 -->|超限| M4X["显式报错<br/>不静默降级"]
        M4 -->|未超限| M5["以普通输入方式提交子任务<br/>输入 + 回执同一事务提交<br/>子任务里写明目标智能体与任务内容"]
        M5 --> M6["事务提交后投递子任务到队列"]
        M6 --> M7["主 Agent 调用 等待输入<br/>释放自己的执行名额，不轮询"]
    end

    M6 -->|Redis 队列| Q[("待执行任务")]

    subgraph CHILD["子 Agent 所在会话 B（执行进程 2，可能是另一台机器）"]
        direction TB
        C1["执行进程领取子任务<br/>唯一所有权 + 心跳"] --> C2["加载子会话与它自己的历史<br/>不继承父历史 · 不共享父检查点"]
        C2 --> C3["运行子 Agent<br/>可有自己的工具 · 知识库 · Skill"]
        C3 --> C4{"子任务还要再分？"}
        C4 -->|是| C5["同一条派发流程继续向下<br/>层级深度继续累加"]
        C4 -->|否| C6["子轮次结束<br/>结果归属子任务 result_run_id"]
        C5 --> C6
        C6 --> C7["写入子会话终态并发布事件"]
    end

    Q --> C1
    C7 --> N1
    subgraph RESUME["回到主 Agent（会话 A）"]
        direction TB
        N1["主 Agent 收到子任务结束通知<br/>被唤醒并重新领取执行名额"] --> N2{"读取结果"}
        N2 -->|成功| N3["拿到子轮次最终输出<br/>只认 result_run_id 指向的任务"]
        N2 -->|失败| N4["拿到结构化错误<br/>失败原因 · 是否可重试"]
        N3 --> N5["继续汇总 · 或再派发下一个"]
        N4 --> N5
        N5 --> N6["输出给用户"]
    end

    STOP["停止整棵任务树"] -.->|会话行锁串行化| STOP1["取消在途子轮次<br/>拒绝迟到的新输入提交"]
    STOP1 -.-> CHILD

    classDef main fill:#e9f2fc,stroke:#2f6fb0,color:#1f2933
    classDef child fill:#f2e9fb,stroke:#6f3a9a,color:#1f2933
    classDef resume fill:#e4f5ea,stroke:#2b7a4b,color:#1f2933
    classDef gate fill:#fde8e8,stroke:#a83a3a,color:#1f2933
    classDef store fill:#fde8e8,stroke:#a83a3a,color:#1f2933
    class M1,M2,M3,M4,M5,M6,M7 main
    class C1,C2,C3,C4,C5,C6,C7 child
    class N1,N2,N3,N4,N5,N6 resume
    class M2X,M4X,STOP,STOP1 gate
    class Q store
```

读图要点：

- **子任务就是普通任务**：子会话、子输入、子轮次、子任务走和用户任务完全相同的接收、调度、租约、取消、审计路径，因此天然排队、可观测、可停止。
- **主 Agent 派发后让出执行名额**：调用“等待输入”工具进入挂起，不占 executor；子任务结束后由平台唤醒，不需要轮询。
- **隔离与共享**：子会话有自己的历史与检查点，不继承父对话；工作目录、项目配额与平台配置按项目共享。
- **幂等**：同一工具调用重放只会命中同一个子会话，不能借重放更换名称、模式或目标智能体。
- **失败语义**：父任务失败不影响已派发的子任务；只有“停止整棵树”才取消在途子轮次。

<details>
<summary>展开：一次派发在主 Agent、协作服务与子 Agent 之间的时序</summary>

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户
    participant P as 主 Agent<br/>（会话 A · 执行进程 1）
    participant S as 协作服务
    participant DB as PostgreSQL
    participant Q as Redis 队列
    participant C as 子 Agent<br/>（会话 B · 执行进程 2）

    U->>P: 提问：请分别调研三个方向再汇总
    P->>S: 创建子会话（目标智能体 · 任务描述 · 调用 ID）
    S->>DB: 复核权限；占住父会话行锁；按确定性规则算子会话 ID
    alt 子会话已存在（重放）
        S-->>P: 返回同一子会话，不新建
    else 新建
        S->>DB: 写子会话（父子关系 · 深度） + 子输入 + 回执（同一事务）
        S->>Q: 提交后投递子输入
        S-->>P: 子会话 ID · 子输入 ID
    end
    P->>S: 等待输入（这些子输入）
    Note over P: 释放执行名额，父轮次挂起
    Q->>C: 子任务被另一个执行进程领取
    C->>DB: 执行子轮次，写检查点与输出
    C-->>S: 发布子输入就绪事件
    S-->>P: 唤醒主 Agent
    P->>S: 读取结果（子输入 ID）
    S->>DB: 读取子轮次 → result_run_id → 输出
    S-->>P: 子任务输出或结构化错误
    P->>U: 汇总三个子任务结果并输出
```

</details>

### 4.3 知识检索

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户
    participant A as Agent<br/>（执行进程）
    participant M as 知识库 MCP 服务端
    participant K as 知识库服务
    participant P as PostgreSQL<br/>（pgvector · 知识库与授权）
    participant E as 外部 RAG<br/>（连接器 / MCP）

    A->>M: 本轮首次：列出可用知识库
    M->>K: 计算可见集合
    K->>P: 查询：用户被授权的知识库 · 用户所属部门 · 公开知识库
    K-->>M: 可见知识库列表（含类型与能力标记）
    M-->>A: 列表 → 注入工具描述，Agent 知道能查哪些库

    A->>M: 检索（查询文本 · 知识库 ID 列表 · TopK）
    M->>K: 校验请求内的知识与后端可见集合的交集
    K->>P: 读取本次会话命中的知识库类型与配置
    alt 交集为空
        K-->>A: 显式拒绝：无可用知识库
    else 内置 pgvector
        K->>K: 查询向量化（与写入同一嵌入模型）
        K->>P: HNSW 近邻检索，仅限当前代次与可见知识库
        K->>K: 可选重排 → 截断到 TopK
    else 外接连接器（Dify / 飞书 / Notion）
        K->>E: 解密后的连接参数 + 检索请求
        E-->>K: 第三方原始结果
        K->>K: 映射为统一结构
    else 外部 MCP 检索工具
        K->>E: 出站前复核用户身份 · 连接状态 · 凭证有效期
        E-->>K: 工具返回
        K->>K: 映射为统一结构
    end
    K->>P: 执行后复核：知识库授权是否仍然有效
    K-->>M: 统一检索结果：片段 ID · 知识库 ID · 文件 ID · 内容 · 来源 · 分数
    M-->>A: 片段文本 + 可引用标识
    A->>M: 按需打开文档（文件 ID · 行范围）
    M->>K: 打开文档
    K-->>A: 指定行范围原文
    A->>U: 基于片段生成回答并标注引用来源
```

读图要点：

- **列库先于检索**：Agent 先拿到自己可用的知识库清单，再在清单内检索；后端仍会对每次请求求交集，前端与模型选择都不算授权。
- **三种知识库只在“检索”这一步分叉**：其余步骤（可见性、复核、统一结果结构）完全一致，因此 Agent 引用、前端展示与评测口径统一。
- **审计完整**：每次检索都记录调用用户、命中的库、返回片段与分数，供开启记录与评测复盘。

### 4.4 评测执行

```mermaid
sequenceDiagram
    autonumber
    participant U as 评测管理员
    participant API as 接口进程<br/>（评测用例）
    participant DB as PostgreSQL<br/>（数据集 · 作业 · 结果）
    participant Q as Redis 队列
    participant W as 执行进程<br/>（评测作业）
    participant SYS as 被测系统<br/>（知识库 / Agent · 经公共 API）
    participant J as 评分器<br/>（数值 / 模型判定 · 可选人工）

    U->>API: 发起评测（数据集版本 · 层级 L1-L4 · 被测对象 · 基线）
    API->>DB: 同一事务：登记评测批次 + 后台作业（类型 · 处理器版本 · 载荷）
    API->>Q: 事务提交后投递作业
    API-->>U: 评测批次 ID（可随时查进度）
    Q->>W: 作业被领取

    W->>DB: 领取作业租约 · 心跳续租；加载数据集与检索配置
    loop 逐样本执行（并发受上限约束，每次领取前检查取消）
        alt L1 检索
            W->>SYS: 直接调用知识库检索（问题 · 目标知识库 · 检索参数）
            SYS-->>W: 命中片段（ID · 分数）
        else L2 答案
            W->>SYS: 直接调用知识库检索，必要时用答案模型基于片段生成回答
            SYS-->>W: 回答 + 引用片段
        else L3 轨迹
            W->>SYS: 创建会话 → 提交 → 轮询或订阅到终态
            SYS-->>W: 最终任务输出 + 工具调用序列 + 步数 · 耗时 · Token
        end
        W->>J: 传入（样本 · 输出 · 轨迹）
        J-->>W: 分数 + 理由
        W->>DB: 写逐条结果（样本 · 输出 · 分数 · 理由 · 失败原因）
        Note over W,DB: 每 5 题刷新一次中间指标，失败样本记录原因后继续
    end

    W->>DB: 汇总批次指标，作业置为成功 / 失败
    Note over W,DB: 执行进程崩溃时租约过期，作业被标记失联失败，可人工重跑
    U->>API: 查看报告
    API->>DB: 读取本批次指标 + 基线批次指标
    API-->>U: 分层指标对比 · 回归是否超阈值 · 差异样本清单
```

### 4.5 外部 MCP 工具调用

```mermaid
sequenceDiagram
    autonumber
    participant M as 模型
    participant R as Agent 运行时<br/>（中间件链）
    participant X as 扩展服务
    participant DB as PostgreSQL<br/>（连接配置 · 凭证 · 审计）
    participant E as 外部 MCP 服务<br/>（sse / streamable_http）

    M->>R: 请求工具列表（本轮首次）
    R->>X: 列出可用扩展
    X->>DB: 读取：当前用户可用连接器 · 已启用工具 · 凭证（加密存储）
    X-->>R: 工具目录（外部 MCP 工具 + Skill + Plugin 工具）
    R->>R: 按授权过滤后注入模型上下文
    R->>DB: 缓存本轮工具目录，后续轮次复用

    M->>R: 调用工具（名称 · 参数）
    R->>X: 出站前复核
    X->>DB: 用户身份 · 连接状态 · 工具仍启用 · 凭证未过期
    alt 复核不通过
        X-->>M: 结构化错误（如：凭证已过期，请重新授权）
    else 通过
        X->>E: 调用外部 MCP 工具（请求头带解密后的凭证）
        E-->>X: 返回结果或错误
        X->>X: 结果压缩（超长截断并保留摘要） · 脱敏
        X->>DB: 写调用审计（谁 · 哪个工具 · 耗时 · 是否成功）
        X-->>M: 工具结果
    end

    Note over X,E: 连接断开或凭证轮换时串行化执行，旧授权不能恢复
```

**扩展目录的两种时点**：远程 MCP 与 Skill 在准备本轮上下文时就已装配，模型第一轮即可调用；Plugin 采用渐进披露——模型先调用“加载插件”入口，激活动作在中间件内立即落库，本轮只返回说明，插件携带的工具从**下一轮模型调用**才进入工具目录。停用或已卸载的插件再次调用时返回可读错误，工具列表在每个运行内只解析一次并缓存，运行中途授权被撤销则整次运行中止，而不是继续使用旧目录。

---

## 5. 数据设计

### 5.1 领域实体

```mermaid
erDiagram
    DEPARTMENT ||--o{ USER : "归属"
    USER ||--o{ API_KEY : "持有"
    USER ||--o{ SESSION : "拥有"
    AGENT ||--o{ SESSION : "配置"
    SESSION ||--o{ INPUT : "接收"
    SESSION ||--o{ SESSION : "父派发子"
    SESSION ||--o{ TURN : "产生"
    INPUT ||--|| RECEIPT : "幂等回执"
    INPUT }o--o| TURN : "被消费于"
    TURN ||--o{ RUN : "执行段"
    TURN }o--|| RUN : "最终结果"
    RUN ||--o{ MESSAGE : "输出"
    RUN ||--o{ TOOL_CALL : "调用"
    RUN ||--o{ CHECKPOINT : "检查点"
    KNOWLEDGE_BASE ||--o{ FILE : "原件"
    FILE ||--o{ CHUNK : "分块"
    DATASET ||--o{ EVALUATION_RUN : "执行"

    USER {
        string id PK
        string name
        string role
    }
    API_KEY {
        string id PK
        string user_id FK
        string key_hash
    }
    AGENT {
        string id PK
        string model
        string prompt
    }
    SESSION {
        string id PK
        string agent_id FK
        string owner_id FK
        string workdir
        string parent_id
        string status
    }
    INPUT {
        string id PK
        string session_id FK
        string idem_key
        text content
        string consumed_by
    }
    RECEIPT {
        string idem_key PK
        string input_id FK
    }
    TURN {
        string id PK
        string session_id FK
        string status
        string result_run_id
    }
    RUN {
        string id PK
        string turn_id FK
        int attempt
        string lease_owner
        string status
    }
    MESSAGE {
        string id PK
        string run_id FK
        text content
    }
    TOOL_CALL {
        string id PK
        string run_id FK
        string tool_name
    }
    CHECKPOINT {
        string thread_id PK
        string run_id FK
        string state
    }
    KNOWLEDGE_BASE {
        string id PK
        string type
        string visibility
    }
    FILE {
        string id PK
        string kb_id FK
        string hash
    }
    CHUNK {
        string id PK
        string file_id FK
        vector embedding
        int generation
    }
    JOB {
        string id PK
        string type
        string handler_version
        string status
        string lease_owner
        datetime heartbeat_at
        bool cancel_requested
    }
    DATASET {
        string id PK
        string version
    }
    EVAL_ITEM {
        string id PK
        string dataset_id FK
        text question
        text gold_answer
        jsonb gold_chunk_ids
    }
    EVALUATION_RUN {
        string id PK
        string dataset_id FK
        string baseline_id
        string target_type
    }
    EVAL_RESULT {
        string id PK
        string run_id FK
        string item_id FK
        float score
        text reason
    }
    DATASET ||--o{ EVAL_ITEM : "包含样本"
    EVALUATION_RUN }o--|| DATASET : "锁定版本"
    EVALUATION_RUN ||--o{ EVAL_RESULT : "逐条结果"
    EVAL_ITEM ||--o{ EVAL_RESULT : "被评测"
```


| 实体 | 关键字段 | 说明 |
| --- | --- | --- |
| 用户 / 部门 | 身份、角色 | 权限边界 |
| 智能体 | 模型、提示词、工具、知识库、Skill | 可复用配置 |
| 会话 | 所属智能体、工作目录、状态 | 长期容器 |
| 输入 | 原始内容、幂等键、冻结配置 | 不可变事实 |
| 轮次 | 所属会话、状态、最终结果引用 | 一轮工作 |
| 任务 | 所属轮次、租约、状态、输出 | 执行段 |
| 知识库 | 类型、连接配置、可见范围 | 内置或外接 |
| 分块 | 内容、向量、代次 | pgvector 存储 |
| 数据集 / 评测 | 样本、指标、基线 | 评测产物 |
| 后台作业 | 类型、处理器版本、载荷 | 异步作业 |

### 5.2 向量存储（pgvector）

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE chunks (
    id            text PRIMARY KEY,          -- 含代次标识，重索引后可对齐
    kb_id         text NOT NULL,
    file_id       text NOT NULL,
    chunk_index   int  NOT NULL,
    content       text NOT NULL,
    metadata      jsonb NOT NULL DEFAULT '{}',
    embedding     vector(1024) NOT NULL,     -- 维度随嵌入模型固定
    generation    int  NOT NULL DEFAULT 0,
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX chunks_embedding_idx
    ON chunks USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

CREATE INDEX chunks_scope_idx ON chunks (kb_id, generation);
```

| 设计点 | 说明 |
| --- | --- |
| 同库同事务 | 分块元数据与向量一起提交，不存在双写不一致 |
| 代次隔离 | 重索引期间新旧代次并存，检索只查当前代次 |
| 向量维度 | 维度随嵌入模型固定，切换模型需重建并重新评测 |
| 索引参数 | HNSW 参数按数据量与召回目标实测调优 |
| 重排 | 先向量召回候选，再由重排模型精排 |

### 5.3 数据保留与归档

| 数据 | 保留策略 |
| --- | --- |
| 输入与回执 | 长期保留，支撑幂等与审计 |
| 轮次与任务 | 长期保留；大体积输出转存文件 |
| 运行检查点 | 按会话活跃度与轮次保留策略清理 |
| 事件流缓存 | 短期保留，过期后由数据库快照恢复 |
| 评测结果 | 按数据集版本保留，支撑回归对比 |

---

## 6. 部署设计

**本地化部署形态（C6）**：全部组件直接安装在主机上，不使用 Docker、Kubernetes 或任何沙盒。外部依赖只有模型供应商 API、外部 MCP 与外部 RAG——三者都是可选项，全部关闭时平台仍可完成会话、内置知识库与评测。

```mermaid
flowchart LR
    subgraph HOST["单台主机（Linux systemd / macOS launchd）"]
        direction TB
        subgraph SVC["系统服务（包管理器安装，开机自启）"]
            direction LR
            PG["PostgreSQL 16<br/>+ pgvector 扩展<br/>业务 · 检查点 · 向量"]
            RD["Redis 7<br/>队列 · 事件 · 取消"]
            NX["反向代理<br/>TLS 终止 · 限流"]
        end
        subgraph APPP["平台进程（同一系统用户，独立虚拟环境）"]
            direction TB
            APIP["接口进程<br/>api × 1-2"]
            WKP["执行进程<br/>worker × 1-N"]
            MCPH["MCP 托管进程<br/>本地 stdio MCP"]
        end
        subgraph FS["本地数据目录"]
            direction LR
            OBJ["对象存储目录<br/>知识库原件 · 附件"]
            WSD["工作区目录<br/>每个项目一个根"]
            LOG["日志与追踪目录"]
        end
        INIT["初始化进程<br/>迁移 · 扩展校验 · 预置配置（一次性）"]
    end

    EXT1["模型供应商 API"]
    EXT2["外部 MCP（可选）"]
    EXT3["外部 RAG（可选）"]
    EXT4["OIDC 身份提供商（可选）"]

    NX --> APIP
    APIP --> PG
    APIP --> RD
    APIP --> OBJ
    RD --> WKP
    WKP --> PG
    WKP --> WSD
    APIP --> MCPH
    APIP -.-> EXT1
    WKP -.-> EXT1
    WKP -.-> EXT2
    WKP -.-> EXT3
    APIP -.-> EXT4
    APIP --> LOG
    WKP --> LOG
    INIT --> PG
    INIT --> FS

    classDef svc fill:#fde8e8,stroke:#a83a3a,color:#1f2933
    classDef app fill:#fff3dd,stroke:#a86b12,color:#1f2933
    classDef fs fill:#e4f5ea,stroke:#2b7a4b,color:#1f2933
    classDef ext fill:#f2f3f5,stroke:#7b8794,color:#52606d
    class PG,RD,NX svc
    class APIP,WKP,MCPH,INIT app
    class OBJ,WSD,LOG fs
    class EXT1,EXT2,EXT3,EXT4 ext
```

| 部署决策 | 做法 | 为什么不选另一条 |
| --- | --- | --- |
| 不用容器 | 包管理器装系统服务 + 版本目录 + 符号链接切换 | 容器需要镜像仓库与运行时，离线环境多一层维护；无容器时升级与回滚就是切目录与重启服务 |
| 不用沙盒 | 工作区目录 + 路径边界校验 + 配额 | 沙盒需要内核隔离与运维能力；本方案在文件工具层面禁止越界路径与符号链接跟随 |
| 向量与业务同库 | pgvector 放在业务 PostgreSQL 内 | 少一个独立组件、一份备份；分块与元数据可同一事务提交 |
| 对象存储 | 本地文件系统适配器 | 离线可运行，接口与 S3 适配器同形，后续可替换 |
| 密钥 | 环境变量文件 + 数据库内加密列 | 不进仓库、不进日志，轮换与断开可审计 |

### 6.1 组件清单

| 组件 | 版本建议 | 部署形式 |
| --- | --- | --- |
| Python 运行时 | 3.11+ | 系统环境或虚拟环境 |
| PostgreSQL | 16+（含 pgvector） | 系统服务 |
| Redis | 7+ | 系统服务 |
| Node.js | 22+（仅 CLI 与前端构建） | 系统环境 |
| 文档解析组件 | 按需 | Python 包或本地服务 |

### 6.2 启动顺序

```mermaid
flowchart TB
    S1["① 初始化进程（部署脚本执行一次）<br/>数据库迁移与版本校验 · pgvector 扩展与索引校验<br/>内置配置同步 · 数据目录与权限准备"] --> S1Q{"全部成功？"}
    S1Q -->|否| S1X["终止发布<br/>后续组件一律不启动"]
    S1Q -->|是| S2["② 系统服务<br/>PostgreSQL · Redis 开机自启"]
    S2 --> S3["③ 接口进程启动<br/>依赖检查 → 存活探针通过"]
    S3 --> S4Q{"就绪探针通过？<br/>数据库与缓存可用"}
    S4Q -->|否| S4X["拒绝接入流量<br/>服务管理器重试"]
    S4Q -->|是| S5["④ 执行进程启动<br/>租约恢复：盘点失联任务并置为可观察失败<br/>→ 开始领取任务"]
    S5 --> S6["⑤ MCP 托管进程启动（仅在配置了本地 MCP 时）"]
    S6 --> S7["⑥ 开放流量<br/>评测与知识库入库作业可投递"]

    classDef step fill:#fff3dd,stroke:#a86b12,color:#1f2933
    classDef gate fill:#fde8e8,stroke:#a83a3a,color:#1f2933
    classDef done fill:#e4f5ea,stroke:#2b7a4b,color:#1f2933
    class S1,S2,S3,S5,S6 step
    class S1Q,S4Q,S1X,S4X gate
    class S7 done
```

关键约束：每次启动执行进程都要先做**租约恢复**——轮询发现租约到期的任务后，按“会话 → 轮次 → 任务”的固定锁顺序加锁复核，仍处于失联条件才收敛；执行进程晚于接口进程启动是正常的，就绪检查应把“没有在途任务”与“有新执行进程可领取”区分开，避免空队列被误判为不就绪。

### 6.3 健康检查

| 探针 | 含义 | 内容 |
| --- | --- | --- |
| 存活 | 进程本身可用 | 只反映进程状态 |
| 就绪 | 可接收流量 | 数据库、缓存可用；执行进程租约恢复后开始领取——有在途任务时必须存在可领取的执行进程 |
| 业务正确性 | 端到端可用 | 由真实链路测试证明，不由探针证明 |

### 6.4 进程管理

- 使用 systemd（Linux）或 launchd（macOS）守护，异常退出自动重启。
- API 与工作进程以独立系统用户运行，读取环境变量文件。
- 发布采用版本目录 + 符号链接切换；数据库迁移离线执行，先备份后迁移。
- 回滚：切换回旧版本目录并按备份恢复；不可逆迁移不允许原地回滚。

### 6.5 备份与恢复

| 数据 | 方式 | 频率 |
| --- | --- | --- |
| 数据库（业务 + 检查点 + 向量） | 全量转储 + 增量日志 | 每日全量 |
| 工作区与知识库原件 | 快照或增量同步 | 每日 |
| 加密密钥 | 离线保管 | 变更时 |

### 6.6 Windows 开发环境

开发机为纯 Windows（无 Docker、无 WSL）；生产目标不变（Linux systemd / macOS launchd，见 6.1、6.2）。开发环境的目的不是多跑几个组件，而是让本文的核心不变量在与生产相同的约束下真实演练：提交 → 入队 → 执行 → SSE → 强杀恢复。

| 依赖 | 生产形态 | Windows 开发替代 |
| --- | --- | --- |
| PostgreSQL 16 + pgvector | 发行版包 / 源码 | EDB 官方安装器，StackBuilder 加装 pgvector 扩展 |
| Redis（仅传信号） | systemd 单元 | Memurai；或以 PG LISTEN/NOTIFY + 队列表打桩（见 3.7），信号语义不变 |
| 进程守护 | systemd / launchd | NSSM 或 WinSW 注册为 Windows 服务，语义对应 6.4 的自动重启与开机自启 |
| Python 3.11 / Node 22 | 发行版包 | 官方安装器 |

开发完成判据（任一条在 Windows 上跑不通，即视为该模块未过验收）：

- 后台任务全链路：提交 → 入队 → 执行进程执行 → SSE 送达，全程探针可上报存活；
- 租约恢复：强杀执行进程后，租约到期自动接管重跑；
- 知识库写入：文档内容与向量索引在同一事务中要么都成立、要么都回滚。

**Windows 边界**（选型必须绕开，生产组件也不依赖它们）：

- ParadeDB pg_search 无 Windows 版。全文检索在开发期用应用层 jieba 分词 + `tsvector`（simple 字典）模拟，BM25 打分放应用层做融合重排（rank_bm25 / tantivy-py，均有 Windows wheel）。这与 4.3 「应用层 RRF 融合、与检索后端解耦」是同一条路径，不是临时妥协；
- Qdrant 无 Windows 服务端，嵌入式模式仅单进程可用，与 3.7 的分进程执行架构冲突。向量库是否更换仍按 ADR-3 及第 9 章阈值走，不因开发机改变；
- Celery worker 不支持 Windows——这正是 3.7 自研执行进程而非 Celery 的原因，开发机因此无兼容问题。

---

## 7. 技术选型

| 领域 | 选型 | 理由 | 备选 |
| --- | --- | --- | --- |
| 后端框架 | Python 3.11+ / FastAPI / Pydantic v2 | 异步友好，与 AI 生态一致 | Go |
| Agent 编排 | 有状态图框架 + PostgreSQL 检查点 | 显式状态机、可恢复执行 | 自研状态机 |
| 异步任务 | Redis 队列 | 轻量，终态不依赖队列 | Celery |
| 关系数据库 | PostgreSQL 16 | 业务、检查点、向量统一 | — |
| 向量检索 | pgvector（HNSW） | 单实例、单备份、事务一致 | Qdrant |
| 关键词检索 | PostgreSQL 全文索引（`tsvector` + GIN） | 与业务同库，无额外组件，支持中文需配分词字典 | Elasticsearch |
| 混合检索 | 应用层融合两路排名（RRF / 加权） | 与向量库解耦，替换后端不改融合逻辑 | 数据库内融合算子 |
| 缓存与通信 | Redis 7 | 投递、事件、取消 | — |
| 对象存储 | 本地文件系统适配器 | 减少组件 | MinIO |
| 文档解析 | 本地解析引擎（Office/PDF + OCR） | 可离线，按需加载 | 云解析服务 |
| 前端（可选） | Vue 3 + TypeScript | 与后端解耦 | React |
| CLI | TypeScript / Node 22+ | 跨平台单文件分发 | Python |
| MCP 协议 | 官方 SDK（HTTP / SSE / stdio） | 标准协议 | — |
| 身份认证 | JWT + API Key + OIDC | 覆盖 Web、程序、企业三种场景 | — |
| 可观测 | 自托管链路追踪 + 结构化日志 | 可视化执行链 | OpenTelemetry |
| 进程管理 | systemd / launchd | 无容器部署基础 | supervisor |

---

## 8. 非功能设计

### 8.1 安全

| 威胁 | 对策 |
| --- | --- |
| 越权访问知识库 | 后端权限查询为最终边界；每次检索复核用户与会话选择 |
| 工具调用越权 | 每次工具调用前复核授权；高风险工具人工审批 |
| 路径穿越 | 所有文件访问在统一边界内校验，禁止跟随符号链接 |
| 凭证泄露 | 加密存储；日志与响应脱敏；断开与轮换串行化 |
| 提示注入 | 外部内容与系统指令隔离；工具结果视为不可信数据 |
| 任意代码执行 | **不提供命令执行能力**，仅开放显式白名单工具 |

### 8.2 可靠性与一致性

| 场景 | 处理 |
| --- | --- |
| 执行进程崩溃 | 租约过期后形成可观察失败，由恢复流程记录，不静默接管 |
| 消息投递失败 | 以持久化待执行记录为准，由扫描补投同一任务 |
| 外部副作用重复 | 外呼按至少一次语义，需幂等键的下游由调用方携带幂等键 |
| 缓存失效 | 从数据库快照恢复，不从相邻任务推断 |

### 8.3 性能

| 指标 | 目标方式 |
| --- | --- |
| 流式首包 | 事件逐条推送，客户端中断可续传 |
| 检索时延 | HNSW 近似检索 + 重排；按知识库过滤缩小范围 |
| 并发 | 工作进程数 × 单进程并发额度；以任务树为单位限流 |
| 大文件 | 分块读写、流式处理，单次读取内存上限固定 |

### 8.4 可观测性

- 统一请求标识贯穿 API、调度、执行、工具调用。
- 每次任务记录输入、工具调用、模型调用、输出与耗时。
- 评测与线上执行共用同一 trace 结构，便于问题回溯。

---

## 9. 架构决策记录

| 编号 | 决策 | 理由 | 代价 |
| --- | --- | --- | --- |
| ADR-1 | 不使用容器运行时 | 满足本地化部署约束，减少依赖 | 需自行处理进程守护与依赖隔离 |
| ADR-2 | 不提供代码执行沙盒 | 消除最大攻击面，简化隔离设计 | 失去任意脚本能力，改由白名单工具替代 |
| ADR-3 | 向量库选 pgvector | 与业务库同实例，事务一致、单备份 | 超大规模下召回调优空间小于专用向量库 |
| ADR-4 | 业务终态只存关系库 | 避免缓存与数据库双写不一致 | 读路径需要数据库支撑 |
| ADR-5 | 子 Agent 作为独立会话 | 子任务可独立排队、取消、审批、审计 | 对象数量与存储开销增加 |
| ADR-6 | 外接 RAG 统一结果契约 | 引用与评测口径一致 | 需为每个外部服务做结果映射 |
| ADR-7 | 评测走真实调用链路 | 评测结果可代表线上质量 | 评测成本高于离线构造 |
| ADR-8 | 开发机为纯 Windows，生产目标仍为 Linux/macOS | 三约束（无容器、单机、无沙盒）在开发机即真实演练，环境问题提前暴露（见 6.6） | 部分组件无 Windows 路径（pg_search、Qdrant 服务端、Milvus、MongoDB 8 等），选型必须绕开（见 11） |

---

## 10. 实施路线

| 阶段 | 交付内容 | 验收标准 |
| --- | --- | --- |
| P0 基础 | 进程骨架、初始化、就绪探针 | 真实请求完成一次会话执行 |
| P1 检索 | pgvector 向量检索 + PostgreSQL 全文索引（BM25 口径）+ 应用层混合检索 | 向量 / 关键词 / 混合三种模式的同一评测集指标达到目标值；混合模式不低于单路召回 |
| P2 接口 | 公共 API、CLI、MCP 服务端 | 三种客户端均可完成一次任务 |
| P3 协作 | 主 Agent 派发子 Agent | 子任务独立终态可被精确读取 |
| P4 外接 | 至少一个外接 RAG 连接器 | 检索结果结构与内置一致 |
| P5 评测 | L1–L3 评测与基线对比 | 评测任务可重复运行并产出对比报告 |
| P6 扩展 | 远程与本地 MCP、Skill、Plugin | 授权撤销后工具立即不可用 |

### 主要风险与对策

| 风险 | 对策 |
| --- | --- |
| 无沙盒导致部分能力缺失 | 梳理依赖命令的场景，迁移为白名单工具或外部服务 |
| pgvector 召回不及专用向量库 | 调整索引参数并引入重排，变更前后用同一评测集对比 |
| 外接服务结果结构不一 | 连接器契约测试，强制统一结果结构 |
| 本地 MCP 子进程管理 | 独立进程组、空闲回收、输出限流 |
| 评测成本过高 | 分层采样、并发上限、仅对变更部分重跑 |

---

## 11. 开源借鉴与二次开发参照

本文三约束（无容器·单机·无沙盒）叠加纯 Windows 开发机（ADR-8）后，「整包选一个平台 fork 起步」不再成立：没有任何项目能原样在这台机器上跑起来。可行做法是以 OpenAgent 为主参照做二次开发，其余项目降级为设计参照或效果对照，组件按本文模块逐个拼装。调研明细见《AI_Platform_OpenSource_Survey.md》，本节未实测项沿用该文档的「未核实」标注惯例。

### 11.1 候选重筛（纯 Windows 条件下）

| 项目 | 许可证 | Windows 开发机可行性 | 在本文中的角色 |
| --- | --- | --- | --- |
| OpenAgent | MIT | ✅ 唯一可整包二开（需替换：Celery→自研执行进程、Weaviate→pgvector、Redis→Memurai） | **二次开发主参照**（对应 3.2、3.5、6.2） |
| CUGA | Apache-2.0 | ✅ 纯 Python + uv，零中间件 | 最小链路验证参照 |
| LocalAGI | MIT | ⚠️ 未核实（Go 可编译，SQLite/cgo 交叉编译有风险） | 设计参照，不跑其原形态 |
| AgenticOS | Apache-2.0 | ❌ 强依赖容器 | 仅设计参照（治理面） |
| LibreChat | MIT | ❌ MongoDB 8 已弃 Windows | 仅看产品形态 |
| Yuxi | MIT | ❌ Milvus / Neo4j 均需服务端 | 仅 CLI 设计参照 |
| RAGFlow | Apache-2.0 | ❌ 底座不可用 | 文档解析效果对照 |
| Dify / FastGPT | 许可证有条件 | ❌ 容器 + 多中间件 | 只读产品形态，不读代码 |

### 11.2 OpenAgent 读法（对着本文模块读）

| 步 | 读什么 | 对应本文 |
| --- | --- | --- |
| 1 | `docs/architecture.md` 与 `api/app/http/app.py` 的启动装配路径 | 6.2 启动顺序 |
| 2 | providers.yaml MCP 注册表 + skills 目录约定 | 3.5 扩展模块 |
| 3 | LangGraph 图组织与 A2A 子代理委派 | 4.2 多智能体协作；注意它缺确定性子会话 ID、租约与深度上限，须按 4.2 补齐 |
| 4 | Celery 任务定义（只读思想，不抄代码） | 3.7 后台任务，落为自研执行进程 |
| 5 | `/docs` OpenAPI 描述 | 3.1 接口模块 |

两处必换：Celery worker → 3.7 自研执行进程（Windows 不支持）；Weaviate → pgvector（维持 ADR-3、5.2，同事务与权限过滤语义不降级）。不抄清单：A2A 委派按 4.2 自研，handoff 语义参考 OpenAI Agents SDK；Celery 调度细节、Weaviate 连接层、鉴权细节均不抄。本表的可执行版本——带执行顺序、动手项与产出物——见 11.5。

### 11.3 组件级复用清单

| 本文模块 | 复用来源 | 许可证 | 说明 |
| --- | --- | --- | --- |
| 编排（3.2） | LangGraph + langgraph-checkpoint-postgres | MIT | 检查点落 PG，与 5.2 同库 |
| 子代理 / handoff 语义 | OpenAI Agents SDK、deepagents | MIT | 抄接口语义，不抄实现，按 4.2 自建 |
| 向量检索（5.2） | pgvector | PostgreSQL License | 维持 ADR-3，更换按第 9 章阈值 |
| GraphRAG（可选） | LightRAG（PGVector 后端） | MIT | PG 后端完整度未核实，接入前评测 |
| 文档解析（3.6） | Docling | MIT | Windows 可跑；RAGFlow 仅作输出质量对照 |
| MCP 接入（3.5） | MCP Python SDK | MIT | — |
| 可观测（8.4） | OpenTelemetry + Jaeger all-in-one | Apache-2.0 | 单 Go 二进制，Windows 友好 |
| 评测（3.4） | 自研 | — | coze-loop 部署偏容器，仅抄表结构与流程设计 |
| CLI | 自研（TS / Node 22） | — | 命令面借 Yuxi `yuxi-cli remote add/use/ping` 的设计 |

### 11.4 设计参照要点（读设计，不抄代码）

- **LocalAGI**：能力收拢为单进程的思路；`/cmd` 命令体系；知识库 MCP 化的接口形状 → 反哺 3.3；
- **AgenticOS**：审批预算（按会话计的工具调用额度）与审计日志字段 → 反哺 3.8 与 8.1 的治理面；
- **CUGA**：零中间件（无 Redis、无独立向量库）的最小链路如何保持终态一致；策略式审批；
- **Yuxi**：`remote add` / `use` / `ping` 三命令的 CLI 交互；Langfuse 字段映射可对照 3.4 评测字段设计；
- **Dify / FastGPT**：只看产品形态与知识库运营交互，许可证条件禁止抄代码。

### 11.5 二开阅读与动手清单（对着 OpenAgent 与 Yuxi 仓库）

按序勾完，每项交出所列产出物。动手项必须在 Windows 开发机完成：跑不通即说明 6.6 的路径错了，先纠正做法再继续。仓库内路径以《AI_Platform_OpenSource_Survey.md》4.1 / 4.2 为准，动手当天先 `git ls-files` 核对——路径不符即上游漂移，注明后再继续（未核实项沿用该文档标注惯例）。

**OpenAgent（二开主参照：先跑起来，再拆解）**

| 序 | 勾选项 | 产出物 | 对应章节 |
| --- | --- | --- | --- |
| 1 | 通读 `docs/architecture.md`，对照本文 2.1、2.2 | 进程与分层差异清单（它没有的：租约、就绪探针、终态约束） | 2.1 · 2.2 |
| 2 | 动手：`cp .env.example .env` 指向本地 PG16，`pip install -r requirements.txt` → `flask db upgrade --directory internal/migration` → `flask run`（Weaviate 关掉、先用 FAISS 跑通其原形态，仅为启动验证，不是本文 5.2 的同事务路线） | 启动通过 / 卡点记录（重点：无 Windows wheel 的依赖） | 6.6 |
| 3 | 动手：本地起服务，对着 OpenAPI 描述打一次会话请求，断点记录入口 → 图 → 工具 → 落库的完整链路 | 与 2.3 图 4 的逐环节对照表，标出它缺的环节 | 3.1 · 3.2 |
| 4 | 通读图装配与中间件挂点：钩子清单与执行顺序 | 中间件链清单表 | 3.2 |
| 5 | 通读一个 Celery 任务从入队到终态：状态在哪落库、失败怎么重试、取消怎么传 | 3.7 自研执行进程需求清单（租约、心跳、取消、强杀恢复逐项对照） | 3.7 |
| 6 | 通读 `mcp_tools/providers.yaml` 与 `internal/core/skills/catalog` | 3.5 的 MCP 注册表 schema 与 Skill 目录约定（取结构，内容重写） | 3.5 |
| 7 | 通读 A2A 委派入口与子代理生命周期 | 与 4.2 三条要求（确定性子会话 ID / 租约 / 深度上限）的差异表 | 4.2 |
| 8 | 清点 Flask-SocketIO 事件集合：事件名、载荷、时序保证 | 3.1 SSE 事件枚举（通道换成 SSE，事件语义一一对应） | 3.1 |
| 9 | 动手收尾：全库 grep Weaviate 与 Celery 的引用面 | 两处必换的替换面评估——引用是否收拢在连接层 / 任务装饰器，散落到业务代码即换前加围栏 | 3.7 · 5.2 |

**Yuxi（不二开，只精读四件事，不部署）**

| 序 | 勾选项 | 产出物 | 对应章节 |
| --- | --- | --- | --- |
| 1 | 精读 `packages/yuxi-cli`：`remote add` / `use` / `ping` 命令面、凭据存储、上下文切换 | CLI 命令面设计稿（按 3.1 定稿，TS 实现） | 3.1 |
| 2 | 精读 `knowledge-mcp`：知识库暴露成 MCP server 的工具定义与返回结构 | 3.3 知识库 MCP 化接口形状 + ADR-6 结果契约字段表 | 3.3 · 4.3 |
| 3 | 精读其 Langfuse 接入点：user_id / session_id / trace 嵌套结构 | 3.4 评测字段与链路字段的映射表 | 3.4 |
| 4 | 读 `/api/system/ready` 与监控看板字段（Token 用量、并发、任务状态） | 6.3 就绪探针与 8.4 可观测字段清单 | 6.3 · 8.4 |
| 5 | 读会话协作的目录 / 文件共享实现 | 3.6 工作区共享与权限边界对照 | 3.6 |
| 6 | 可选（开发机外）：临时 Linux / 云主机 `docker compose --profile container up` 跑一次原形态，截图看板与 Langfuse 面板 | 效果基准——「好」长什么样 | — |

Yuxi 不做的事：不在开发机跑其全栈（Milvus / Neo4j 无 Windows 路径，见 11.1）；不逐代码搬它的 DeepAgents 多智能体调度——其并发模型与 4.2 子会话独立方案不一致，委派语义按 11.3 走 Agents SDK。

**收口验收**：两表动手项全部有记录后，写一页《二开启动备忘》——三处必换（Celery→自研执行进程、Weaviate→pgvector、Redis→Memurai）的替换设计、两处借鉴接口形状（CLI 命令面 / 知识库 MCP）、读码发现的待决问题；该备忘作为第 10 章 P0 阶段的直接输入。

---

## 附录：图与修改入口

文档中的全部图以内嵌 Mermaid 代码块书写，不依赖任何图片文件、生成脚本或渲染工具，在 GitHub、VitePress（装好 Mermaid 插件）与常见 Markdown 编辑器中均可直接渲染。每张图都自带背景与读图要点，不需要来回翻章节。

| 编号 | 图 | 类型 | 所在章节 | 对应能力 |
| --- | --- | --- | --- | --- |
| 1 | 系统边界 | 边界图 | 1.5 | 全部 |
| 2 | 逻辑架构 | 分层架构图 | 2.1 | 全部 |
| 3 | 进程架构 | 进程部署图 | 2.2 | C2 · C6 |
| 4 | 从接口到结果的一条完整链路 | 流程图 | 2.3 | C1 · C2 · C3 · C4 · C5 |
| 5 | 中间件链（每轮模型调用的循环） | 流程图 | 3.2 | C2 · C5 |
| 6 | 主 Agent 派发子 Agent | 时序图 | 3.2 | C2 |
| 7 | 知识库写入与读取 | 流程图 | 3.3 | C3 |
| 8 | 评测流水线 | 流程图 | 3.4 | C4 |
| 9 | 会话任务执行 | 时序图 | 4.1 | C1 · C6 |
| 10 | 多智能体协作 | 流程图 | 4.2 | C2 |
| 11 | 一次派发的时序（4.2 折叠） | 时序图 | 4.2 | C2 |
| 12 | 知识检索 | 时序图 | 4.3 | C3 |
| 13 | 评测执行 | 时序图 | 4.4 | C4 |
| 14 | 外部 MCP 工具调用 | 时序图 | 4.5 | C5 |
| 15 | 数据模型 | ER 图 | 5.1 | 全部 |
| 16 | 本地化部署形态 | 部署图 | 6 章开头 | C6 |
| 17 | 启动顺序与就绪门槛 | 流程图 | 6.2 | C6 |

修改方法：直接在对应代码块内改文字或增删节点，Mermaid 会自动重新排版。

- **架构 / 组件 / 流程类**（`flowchart`）：节点写作 `ID["显示文字<br/>第二行"]`，连线写作 `A --> B`（`-.->` 为虚线，`-->|标签|` 为带标签的箭头）。子图用 `subgraph 名称["标题"] ... end`。
- **时序图**（`sequenceDiagram`）：先声明 `participant 别名 as 显示名`；消息 `发送方->>接收方: 文字`，返回 `-->>`；分组用 `loop ... end`、`opt ... end`、`par ... and ... end`、`alt ... else ... end`；注释 `Note over 角色: 文字`。
- **ER 图**（`erDiagram`）：关系写作 `A ||--o{ B : "说明"`，实体内逐行列出字段，末尾标注 `PK` 或 `FK`。

配色说明：部分图使用 `classDef` 定义浅色填充，与正文的层级配色对应；如不需要可整段删除，不影响结构。
