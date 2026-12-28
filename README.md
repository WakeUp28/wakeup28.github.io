# WakeUp28 站点

写一个 Markdown，推上来，自动发布到 <https://wakeup28.github.io/>。没有密码、没有密钥、没有额外配置。

## 怎么发文章（唯一要做的事）

```bash
# 1. 新建或修改任何一个 .md（放在哪个文件夹都行）
git add docs/我的新文章.md
git commit -m "docs: 新增 我的新文章"
git push
```

推送后 GitHub Actions 自动构建并发布，1~2 分钟后可访问：

> `docs/我的新文章.md` → `https://wakeup28.github.io/docs/我的新文章/`
>
> `随便哪个文件夹/我的文章.md` → `https://wakeup28.github.io/随便哪个文件夹/我的文章/`

**文件夹不用登记。** 仓库根目录下任何一个「里面有 `.md` 的文件夹」都会自动变成网站上的一个栏目，栏目名默认就是文件夹名。

## 目录结构

| 路径 | 作用 |
| --- | --- |
| 任意文件夹（`docs/`、`learn/`、`notes/`…） | 文章目录。**有 `.md` 就自动成为栏目**，不用登记 |
| `site.config.mjs` | 站点标题、简介；可选地改栏目显示名/排序 |
| `assets/base.css`、`assets/site.js` | 样式与前端脚本（目录高亮、代码复制、mermaid 渲染） |
| `scripts/build.mjs` | Markdown → HTML |
| `scripts/site-server.mjs` | 本地预览服务器 |
| `.github/workflows/pages.yml` | 推送即构建发布 |

## 首次启用（只需一次）

1. 仓库 **Settings → Pages → Build and deployment → Source** 选 **GitHub Actions**
2. `git push` 一次，工作流跑完站点就上线了

> 之前那套密码加密、GitHub Secrets 已经全部移除，不需要再配置任何 Secret。

## 文章里能用的东西

- **标题**：第一个 `# 一级标题` 作为文章标题和侧边栏名称
- **mermaid 图**：` ```mermaid ` 代码块直接渲染成图
- **代码高亮**：其它代码块自动高亮 + 一键复制
- **表格**：自动加横向滚动，宽表不会撑破版面
- **目录**：页面右侧自动生成，滚动时高亮当前章节
- **中文文件名**没问题，浏览器会自动编码 URL

可选 front matter（不写也行）：

```markdown
---
title: 自定义标题     # 默认用第一个 # 标题
description: 列表摘要  # 显示在栏目的文章列表里
date: 2026-01-01      # 可省略
order: 1              # 列表排序，数字小的在前
draft: true           # 草稿，不发布
---
```

其他约定：

- 文件名以 `_` 开头会被跳过（可放草稿）
- 栏目根目录的 `README.md` / `index.md` 会作为该栏目首页的开场内容
- 文章里引用的图片等文件会原样复制，相对路径自动改写；`docs/` 下的图片跟着文章一起发

## 新增一个栏目

**不需要改任何配置。** 新建文件夹、放 `.md`、推送即可，例如：

```bash
mkdir notes && echo "# 第一篇笔记" > notes/第一篇.md
git add notes && git commit -m "notes: 新栏目" && git push
```

→ 自动出现 `https://wakeup28.github.io/notes/`，栏目名显示为 `notes`。

只有下面两种情况才需要动 `site.config.mjs`：

- **想改显示名/描述/排序**：在 `sections` 里加一行 `{ dir: 'notes', title: '笔记', description: '杂项笔记' }`（列出的排前面，没列出的按文件夹名排在后面）
- **想把某个文件夹排除在站点外**（比如放草稿的目录）：加进 `excludeDirs`，例如 `excludeDirs: ['drafts']`

其他规则：

- 文件夹名以 `_` 或 `.` 开头不会被扫描
- 文件夹里没有 `.md` 时自动跳过，不会报错，也不会出现在导航里
- 嵌套子目录没问题：`docs/专题/某文.md` → `/docs/专题/某文/`

## 本地预览

```bash
npm install
npm run preview     # 构建并在 http://127.0.0.1:4173/ 打开
```

只想构建不预览：`npm run build`，产物在 `_site/`（已被 gitignore）。

## 说明

- 仓库和站点都是**公开**的，任何拿到链接的人都能读，内容也会被搜索引擎收录。
- 如果以后想加访问控制，得换方案（例如自定义域名 + Cloudflare Access）；纯 GitHub Pages 只能做「浏览器端加密」，就是上一版删掉的那套。
