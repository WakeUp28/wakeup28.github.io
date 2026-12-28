import { urlFor } from './config.mjs';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildToc(headings) {
  const items = headings.filter((heading) => heading.level === 2 || heading.level === 3);
  if (items.length < 3) return '';

  const rows = items
    .map(
      (heading) =>
        `<li class="toc-lv${heading.level}"><a href="#${escapeHtml(heading.slug)}">${escapeHtml(
          heading.text
        )}</a></li>`
    )
    .join('\n');

  return `<nav class="toc" aria-label="本页目录">
  <div class="toc-title">本页目录</div>
  <ul class="toc-list">
${rows}
  </ul>
</nav>`;
}

function renderTopbar(config, sections, activeDir) {
  const links = sections
    .map((section) => {
      const active = section.dir === activeDir ? ' active' : '';
      return `<a class="topnav-link${active}" href="${escapeHtml(urlFor(config, `${section.dir}/`))}">${escapeHtml(
        section.title
      )}</a>`;
    })
    .join('\n      ');

  return `<header class="topbar">
  <button class="sidebar-toggle" type="button" aria-label="展开目录">☰</button>
  <a class="brand" href="${escapeHtml(urlFor(config, ''))}">${escapeHtml(config.site.title)}</a>
  <nav class="topnav">
      ${links}
  </nav>
</header>`;
}

function renderSidebar(config, section, pages) {
  if (!section) return '';

  const items = pages
    .map((page) => {
      const active = page.current ? ' class="active"' : '';
      return `<li><a${active} href="${escapeHtml(page.url)}">${escapeHtml(page.title)}</a></li>`;
    })
    .join('\n        ');

  return `<aside class="sidebar" id="sidebar">
    <div class="sidebar-head">
      <a href="${escapeHtml(urlFor(config, `${section.dir}/`))}">${escapeHtml(section.title)}</a>
    </div>
    <ul class="sidebar-list">
        ${items || '<li class="empty">暂无文章</li>'}
    </ul>
</aside>`;
}

function htmlShell({ config, title, description, bodyClass, content }) {
  const siteTitle = escapeHtml(config.site.title);
  const fullTitle = title && title !== config.site.title ? `${escapeHtml(title)} · ${siteTitle}` : siteTitle;
  const desc = escapeHtml(description || config.site.description || '');

  return `<!DOCTYPE html>
<html lang="${escapeHtml(config.site.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${fullTitle}</title>
<meta name="description" content="${desc}">
<link rel="stylesheet" href="${escapeHtml(urlFor(config, 'assets/style.css'))}">
</head>
<body class="${bodyClass}">
${content}
<script src="${escapeHtml(urlFor(config, 'assets/mermaid.min.js'))}"></script>
<script src="${escapeHtml(urlFor(config, 'assets/site.js'))}"></script>
</body>
</html>
`;
}

export function renderDocPage({ config, page, section, sections, sidebarPages, body, headings }) {
  const toc = buildToc(headings);
  const hasToc = toc ? ' has-toc' : '';

  const content = `${renderTopbar(config, sections, section?.dir)}
<div class="layout${hasToc}">
${renderSidebar(config, section, sidebarPages)}
  <main class="content">
    <article class="doc" id="doc-content">
${body}
    </article>
    <footer class="footer">
      <span>${escapeHtml(config.site.title)}</span>
    </footer>
  </main>
${toc ? `  ${toc}` : ''}
</div>`;

  return htmlShell({
    config,
    title: page.title,
    description: page.description,
    bodyClass: 'page-doc',
    content,
  });
}

export function renderSectionIndex({ config, section, sections, sidebarPages, body, articles }) {
  const cards = articles
    .map(
      (article) => `<li class="card">
        <a class="card-link" href="${escapeHtml(article.url)}">
          <span class="card-title">${escapeHtml(article.title)}</span>
          ${article.description ? `<span class="card-desc">${escapeHtml(article.description)}</span>` : ''}
          ${article.date ? `<span class="card-meta">${escapeHtml(article.date)}</span>` : ''}
        </a>
      </li>`
    )
    .join('\n      ');

  const list =
    articles.length === 0
      ? '<p class="empty-hint">这个栏目还没有文章。</p>'
      : `<ul class="card-grid">\n      ${cards}\n    </ul>`;

  const content = `${renderTopbar(config, sections, section.dir)}
<div class="layout">
${renderSidebar(config, section, sidebarPages)}
  <main class="content">
    <article class="doc" id="doc-content">
      ${body || `<h1>${escapeHtml(section.title)}</h1>`}
      ${articles.length > 0 ? `<h2>文章列表</h2>${list}` : list}
    </article>
    <footer class="footer">
      <span>${escapeHtml(config.site.title)}</span>
    </footer>
  </main>
</div>`;

  return htmlShell({
    config,
    title: section.title,
    description: section.description,
    bodyClass: 'page-section',
    content,
  });
}

export function renderHome({ config, sections }) {
  const cards = sections
    .map(
      (section) => `<li class="home-card">
        <a href="${escapeHtml(urlFor(config, `${section.dir}/`))}">
          <h2>${escapeHtml(section.title)}</h2>
          <p>${escapeHtml(section.description || '')}</p>
          <span class="home-card-count">${section.articleCount} 篇文章</span>
        </a>
      </li>`
    )
    .join('\n      ');

  const content = `${renderTopbar(config, sections, null)}
<div class="home">
  <section class="hero">
    <h1>${escapeHtml(config.site.title)}</h1>
    ${config.site.subtitle ? `<p class="hero-sub">${escapeHtml(config.site.subtitle)}</p>` : ''}
    ${config.homepage.intro ? `<p class="hero-intro">${escapeHtml(config.homepage.intro)}</p>` : ''}
  </section>
  <ul class="home-grid">
      ${cards}
  </ul>
  <footer class="footer">
    <span>${escapeHtml(config.site.title)}</span>
    <span>${escapeHtml(config.site.url || '')}</span>
  </footer>
</div>`;

  return htmlShell({
    config,
    title: config.site.title,
    description: config.site.description,
    bodyClass: 'page-home',
    content,
  });
}
