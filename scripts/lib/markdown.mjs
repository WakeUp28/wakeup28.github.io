import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';

/** GitHub 风格的标题锚点：保留中文，去掉标点，空格变连字符。 */
export function githubSlugify(text) {
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M} _-]/gu, '')
    .replace(/ /g, '-');
}

function inlineToText(token) {
  if (!token) return '';
  if (Array.isArray(token.children) && token.children.length > 0) {
    return token.children
      .map((child) => {
        if (child.type === 'text' || child.type === 'code_inline') return child.content;
        if (child.type === 'image') return child.content || '';
        return '';
      })
      .join('');
  }
  return String(token.content || '');
}

export function createMarkdown() {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    breaks: false,
    typographer: false,
  });

  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx];
    const lang = String(token.info || '').trim().split(/\s+/)[0].toLowerCase();
    const code = token.content;

    if (lang === 'mermaid') {
      return `<div class="mermaid-block"><pre class="mermaid">${md.utils.escapeHtml(code)}</pre></div>\n`;
    }

    let body = md.utils.escapeHtml(code);
    let className = 'hljs';
    if (lang && hljs.getLanguage(lang)) {
      try {
        body = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
        className = `hljs language-${lang}`;
      } catch {
        /* 回退为纯文本 */
      }
    }

    const label = lang || 'text';
    return (
      `<div class="code-block" data-lang="${md.utils.escapeHtml(label)}">` +
      `<button class="copy-btn" type="button" aria-label="复制代码">复制</button>` +
      `<pre><code class="${className}">${body}</code></pre>` +
      `</div>\n`
    );
  };

  return md;
}

/**
 * 渲染 Markdown，同时给标题注入 GitHub 兼容的 id，并返回标题树。
 */
function rewriteInlineUrls(tokens, rewriteUrl) {
  for (const token of tokens) {
    if (Array.isArray(token.children) && token.children.length > 0) {
      rewriteInlineUrls(token.children, rewriteUrl);
    }

    if (token.type === 'link_open') {
      const href = token.attrGet('href');
      if (href) token.attrSet('href', rewriteUrl(href));
    } else if (token.type === 'image') {
      const src = token.attrGet('src');
      if (src) token.attrSet('src', rewriteUrl(src));
    }
  }
}

export function renderMarkdown(md, source, options = {}) {
  const tokens = md.parse(source, {});
  const headings = [];
  const used = new Map();

  if (options.rewriteUrl) {
    rewriteInlineUrls(tokens, options.rewriteUrl);
  }

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    if (token.type !== 'heading_open') continue;

    const text = inlineToText(tokens[i + 1]).trim();
    const base = githubSlugify(text) || 'section';
    const seen = used.get(base) || 0;
    used.set(base, seen + 1);
    const slug = seen === 0 ? base : `${base}-${seen}`;

    token.attrSet('id', slug);
    headings.push({ level: Number(token.tag.slice(1)), text, slug });
  }

  let html = md.renderer.render(tokens, md.options, {});
  html = html.replace(/<table>/g, '<div class="table-wrap"><table>').replace(/<\/table>/g, '</table></div>');

  return { html, headings };
}
