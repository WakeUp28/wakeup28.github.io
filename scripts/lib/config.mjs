import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CONFIG_FILE = 'site.config.mjs';

// 这些目录永远不会被当成栏目
const RESERVED_DIRS = new Set(['node_modules', 'assets', 'scripts', 'public', 'static', 'images', 'img']);

function hasMarkdown(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (hasMarkdown(full)) return true;
    } else if (/\.md$/i.test(entry.name)) {
      return true;
    }
  }
  return false;
}

/** 扫描仓库根目录：任何包含 .md 的文件夹都是一个栏目 */
function discoverSectionDirs(root, excluded) {
  const found = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    if (name.startsWith('.') || name.startsWith('_')) continue;
    if (RESERVED_DIRS.has(name) || excluded.has(name)) continue;
    if (hasMarkdown(path.join(root, name))) found.push(name);
  }
  return found.sort((a, b) => a.localeCompare(b, 'zh'));
}

export async function loadConfig() {
  const configPath = path.resolve(CONFIG_FILE);
  if (!fs.existsSync(configPath)) {
    throw new Error(`找不到 ${CONFIG_FILE}，请在仓库根目录运行。`);
  }

  const mod = await import(`${pathToFileURL(configPath).href}?t=${Date.now()}`);
  const config = mod.default;
  if (!config) throw new Error(`${CONFIG_FILE} 必须默认导出配置对象。`);

  config.site = config.site || {};
  config.site.title = config.site.title || 'My Site';
  config.site.basePath = normalizeBasePath(config.site.basePath || '/');
  config.site.lang = config.site.lang || 'zh-CN';
  config.outDir = config.outDir || '_site';
  config.homepage = config.homepage || {};

  const declared = Array.isArray(config.sections) ? config.sections : [];
  const excluded = new Set(config.excludeDirs || []);

  let dirs;
  if (config.autoSections === false) {
    // 只用显式声明的栏目
    dirs = declared.map((section) => section.dir);
  } else {
    // 自动发现 + 显式声明（声明过的排前面，并可用来自定义标题）
    dirs = [
      ...declared.map((section) => section.dir),
      ...discoverSectionDirs(process.cwd(), excluded),
    ];
  }

  const byDir = new Map();
  for (const section of declared) {
    if (!section.dir) throw new Error('sections 中每一项都必须有 dir 字段。');
    byDir.set(normalizeDir(section.dir), section);
  }

  const seen = new Set();
  config.sections = [];
  for (const rawDir of dirs) {
    const dir = normalizeDir(rawDir);
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    const declaredSection = byDir.get(dir) || {};
    config.sections.push({
      dir,
      title: declaredSection.title || dir,
      description: declaredSection.description || '',
    });
  }

  return config;
}

function normalizeDir(dir) {
  return String(dir).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

export function normalizeBasePath(basePath) {
  let value = String(basePath || '/').trim();
  if (!value.startsWith('/')) value = `/${value}`;
  if (!value.endsWith('/')) value += '/';
  return value;
}

/** basePath 拼上相对路径，用于 <a href> / <link href> */
export function urlFor(config, relativePath = '') {
  const clean = String(relativePath).replace(/^\/+/, '');
  return config.site.basePath + clean;
}
