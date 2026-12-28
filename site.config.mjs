/**
 * 站点配置（无密码、公共仓库）。
 *
 * 想发文章：把 .md 丢进 docs/ 或 learn/，提交推送即可，GitHub Actions 会自动发布。
 * 想加一个新栏目：新建文件夹 + 在下面 sections 里加一行。
 */
export default {
  site: {
    title: 'WakeUp28',
    subtitle: '架构设计与学习笔记',
    description: 'WakeUp28 的架构设计文档与学习笔记。',
    author: 'WakeUp28',
    // 自定义域名时改成 "https://your-domain.com/"
    url: 'https://wakeup28.github.io',
    // 用户主页仓库（xxx.github.io）保持 "/"；
    // 项目仓库（xxx.github.io/repo/）改成 "/repo/"。
    basePath: '/',
    lang: 'zh-CN',
  },

  // 构建产物目录（已被 .gitignore 忽略）
  outDir: '_site',

  homepage: {
    intro: '这里是我的长期笔记库：架构设计、技术方案与学习记录。',
  },

  // 一个文件夹 = 一个栏目。文件夹不存在或没有 .md 时会自动跳过。
  sections: [
    { dir: 'docs', title: '文档', description: '架构设计、技术方案与决策记录' },
    { dir: 'learn', title: '学习笔记', description: '读书笔记与技术学习记录' },
  ],
};
