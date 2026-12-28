/**
 * 站点配置（无密码、公共仓库）。
 *
 * 发文章：随便找个文件夹放 .md，提交推送就会自动发布。
 *   仓库根目录下任何一个「里面有 .md 的文件夹」都会自动变成网站上的一个栏目，
 *   不需要在这里登记。docs/ 里放 md → /docs/xxx/，notes/ 里放 md → /notes/xxx/。
 *
 * 下面 sections 只是「可选的个性化设置」：想改某个栏目的显示名 / 排序 / 描述才需要写。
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

  // true（默认）= 自动发现所有含 .md 的文件夹；false = 只用下面 sections 里登记的
  autoSections: true,

  // 不想被自动发布的文件夹写在这里（比如放草稿的目录）
  excludeDirs: ['drafts', 'templates'],

  homepage: {
    intro: '这里是我的长期笔记库：架构设计、技术方案与学习记录。',
  },

  // 可选：只写你想改显示名/顺序的栏目。
  // 这里列出的会排在导航前面；没列出的（自动发现的）按文件夹名排在后面，标题就是文件夹名。
  sections: [
    { dir: 'docs', title: '文档', description: '架构设计、技术方案与决策记录' },
    { dir: 'learn', title: '学习笔记', description: '读书笔记与技术学习记录' },
  ],
};
