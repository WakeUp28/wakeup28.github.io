import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';

import { loadConfig, urlFor } from './lib/config.mjs';
import { createMarkdown, renderMarkdown } from './lib/markdown.mjs';
import { renderDocPage, renderSectionIndex, renderHome } from './lib/layout.mjs';

const MARKDOWN_EXT = /\.md$/i;

function walk(dir) {
  const files = [];
  if (!fs.existsSync(dir)) return files;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

function safeSegment(name) {
  return name.replace(/[\\/:*?"<>|#%]/g, '-').trim() || 'untitled';
}

function writeFile(filePath, contents) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
}

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function splitSuffix(href) {
  const match = href.match(/^([^?#]*)([?#].*)?$/);
  return { pathPart: match ? match[1] : href, suffix: match && match[2] ? match[2] : '' };
}

function makeUrlRewriter(config, section, articleDirPosix) {
  return (href) => {
    if (!href) return href;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) return href;

    const { pathPart, suffix } = splitSuffix(href);
    const isSiteAbsolute = pathPart.startsWith('/');
    const resolved = isSiteAbsolute
      ? path.posix.normalize(pathPart).replace(/^\/+/, '')
      : path.posix.normalize(path.posix.join(section.dir, articleDirPosix, pathPart));

    if (MARKDOWN_EXT.test(resolved)) {
      const asArticle = resolved
        .replace(MARKDOWN_EXT, '')
        .replace(/(^|\/)index$/i, '')
        .replace(/(^|\/)readme$/i, '');
      return `${urlFor(config, asArticle ? `${asArticle}/` : '')}${suffix}`;
    }

    return `${urlFor(config, resolved)}${suffix}`;
  };
}

function copyAssets(outDir) {
  const baseCss = fs.readFileSync(path.join('assets', 'base.css'), 'utf8');
  const hljsCss = fs.readFileSync(path.join('node_modules', 'highlight.js', 'styles', 'github.css'), 'utf8');
  writeFile(path.join(outDir, 'assets', 'style.css'), `${baseCss}\n\n/* --- highlight.js --- */\n${hljsCss}`);

  copyFile(path.join('assets', 'site.js'), path.join(outDir, 'assets', 'site.js'));
  copyFile(
    path.join('node_modules', 'mermaid', 'dist', 'mermaid.min.js'),
    path.join(outDir, 'assets', 'mermaid.min.js')
  );
  writeFile(path.join(outDir, '.nojekyll'), '');
}

/** 读盘 + 渲染某个栏目的全部 Markdown */
function scanSection(config, section, md) {
  const sectionAbs = path.resolve(section.dir);
  const files = walk(sectionAbs);
  const staticAssets = [];
  let intro = null;
  const articles = [];

  for (const file of files) {
    const rel = path.relative(sectionAbs, file).split(path.sep).join('/');

    if (!MARKDOWN_EXT.test(rel)) {
      staticAssets.push({ file, rel });
      continue;
    }
    if (rel.split('/').some((segment) => segment.startsWith('_'))) continue;

    const parsed = matter(fs.readFileSync(file, 'utf8'));
    const frontMatter = parsed.data || {};
    if (frontMatter.draft === true) continue;

    const dirPosix = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel);
    const { html, headings } = renderMarkdown(md, parsed.content, {
      rewriteUrl: makeUrlRewriter(config, section, dirPosix),
    });

    const slugPath = rel
      .replace(MARKDOWN_EXT, '')
      .split('/')
      .map(safeSegment)
      .join('/');

    // 栏目根目录的 README.md / index.md 作为栏目首页开场内容
    if (dirPosix === '' && /^(index|readme)$/i.test(slugPath)) {
      intro = { html, headings };
      continue;
    }

    const firstH1 = headings.find((heading) => heading.level === 1);
    const title = frontMatter.title || (firstH1 && firstH1.text) || path.posix.basename(slugPath);

    articles.push({
      title,
      description: frontMatter.description || '',
      date: frontMatter.date ? String(frontMatter.date).slice(0, 10) : '',
      order: Number.isFinite(frontMatter.order) ? frontMatter.order : 9999,
      html,
      headings,
      url: urlFor(config, `${section.dir}/${slugPath}/`),
      outRel: `${section.dir}/${slugPath}/index.html`,
    });
  }

  articles.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'zh'));

  return { section, articles, intro, staticAssets, hasContent: articles.length > 0 || Boolean(intro) };
}

async function main() {
  const config = await loadConfig();
  const outDir = path.resolve(config.outDir);
  const md = createMarkdown();

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  copyAssets(outDir);

  // 第一遍：确定哪些栏目有内容，导航只列这些，避免空链接
  const scanned = [];
  for (const section of config.sections) {
    const result = scanSection(config, section, md);
    if (!result.hasContent) {
      console.log(`- 跳过空栏目 "${section.title}"（${section.dir}/ 里没有 Markdown）`);
      continue;
    }
    scanned.push(result);
  }

  const navSections = scanned.map(({ section }) => ({ dir: section.dir, title: section.title }));

  // 第二遍：写页面
  for (const { section, articles, intro, staticAssets } of scanned) {
    for (const asset of staticAssets) {
      copyFile(asset.file, path.join(outDir, section.dir, asset.rel));
    }

    const sidebarPages = articles.map((article) => ({ title: article.title, url: article.url }));

    for (const article of articles) {
      const html = renderDocPage({
        config,
        page: { title: article.title, description: article.description },
        section,
        sections: navSections,
        sidebarPages: sidebarPages.map((entry) => ({ ...entry, current: entry.url === article.url })),
        body: article.html,
        headings: article.headings,
      });
      writeFile(path.join(outDir, article.outRel), html);
      console.log(`  ✓ ${article.url}`);
    }

    const indexHtml = renderSectionIndex({
      config,
      section,
      sections: navSections,
      sidebarPages,
      body: intro ? intro.html : '',
      articles: articles.map((article) => ({
        title: article.title,
        description: article.description,
        date: article.date,
        url: article.url,
      })),
    });
    writeFile(path.join(outDir, section.dir, 'index.html'), indexHtml);
    console.log(`  ✓ ${urlFor(config, `${section.dir}/`)}`);
  }

  const homeHtml = renderHome({
    config,
    sections: scanned.map(({ section, articles }) => ({ ...section, articleCount: articles.length })),
  });
  writeFile(path.join(outDir, 'index.html'), homeHtml);

  console.log(`\n✓ 发布完成 -> ${config.outDir}/`);
}

main().catch((error) => {
  console.error(`\n构建失败：${error.message}`);
  if (error.stack) console.error(error.stack.split('\n').slice(1, 4).join('\n'));
  process.exit(1);
});
