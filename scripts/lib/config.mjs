import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CONFIG_FILE = 'site.config.mjs';

export async function loadConfig() {
  const configPath = path.resolve(CONFIG_FILE);
  if (!fs.existsSync(configPath)) {
    throw new Error(`找不到 ${CONFIG_FILE}，请在仓库根目录运行。`);
  }

  const mod = await import(`${pathToFileURL(configPath).href}?t=${Date.now()}`);
  const config = mod.default;
  if (!config || !Array.isArray(config.sections)) {
    throw new Error(`${CONFIG_FILE} 必须默认导出一个包含 sections 数组的对象。`);
  }

  config.site = config.site || {};
  config.site.title = config.site.title || 'My Site';
  config.site.basePath = normalizeBasePath(config.site.basePath || '/');
  config.site.lang = config.site.lang || 'zh-CN';
  config.outDir = config.outDir || '_site';
  config.homepage = config.homepage || {};

  const seen = new Set();
  for (const section of config.sections) {
    if (!section.dir) throw new Error('sections 中每一项都必须有 dir 字段。');
    const key = section.dir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (seen.has(key)) throw new Error(`sections 中 dir 重复：${key}`);
    seen.add(key);
    section.dir = key;
    section.title = section.title || key;
  }

  return config;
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
