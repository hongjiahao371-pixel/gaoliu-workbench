'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const collections = ['docs', 'tasks', 'topics', 'materials', 'schedule'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function invalid(message, code = 400) {
  return Object.assign(new Error(message), { statusCode: code });
}

// 只有第一次启动才允许使用空库，解析错误时保留原件供恢复。
function load(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw new Error('无法读取 ' + file + '，为保护原文件已停止加载', { cause: err });
  }
}
function save(file, value) {
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(value), { encoding:'utf8', flag:'wx', mode:0o600, flush:true });
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}
function checkCollections(input) {
  if (!object(input)) throw invalid('需要 JSON 对象');
  for (const key of collections) {
    if (!(key in input)) continue;
    if (!Array.isArray(input[key])) throw invalid(key + ' 必须是数组');
    const ids = new Set();
    for (const row of input[key]) {
      if (!object(row) || typeof row.id !== 'string' || !row.id || /[<>"'\s]/.test(row.id) || ids.has(row.id))
        throw invalid(key + ' 记录缺少有效编号或编号重复');
      ids.add(row.id);
      for (const name of ['title','raw','body','bodyHtml','content','shortTitle','tags','summary','note','platform']) {
        if (row[name] != null && typeof row[name] !== 'string') throw invalid(key + ' 的 ' + name + ' 应为文本');
      }
    }
  }
  if ('settings' in input && !object(input.settings)) throw invalid('设置格式无效');
  if ('rules' in input && !object(input.rules)) throw invalid('校准规则格式无效');
  for (const name of ['accountNames','urls','ai','typo','templates']) {
    if (input.settings && name in input.settings && !object(input.settings[name])) throw invalid('设置项格式无效 ' + name);
  }
  if (input.settings?.customThemes && (!Array.isArray(input.settings.customThemes) || !input.settings.customThemes.every(object)))
    throw invalid('主题格式无效');
}

function sameEndpoint(previous, next) {
  return previous.provider === next.provider && !!previous.baseUrl &&
    String(previous.baseUrl).replace(/\/+$/, '') === String(next.baseUrl).replace(/\/+$/, '');
}
function mergeAi(previous, patch = {}) {
  const config = { ...previous, ...patch };
  // 表单空值默认沿用同服务商的已存密钥，切换地址绝不带出旧密钥。
  if (!patch.apiKey) config.apiKey = !patch.clearKey && sameEndpoint(previous, config) ? previous.apiKey || '' : '';
  delete config.hasKey;
  delete config.clearKey;
  return config;
}
function publicStore(store) {
  const { apiKey, ...ai } = store.settings.ai;
  return { ...store, settings:{ ...store.settings, ai:{ ...ai, hasKey:!!apiKey } } };
}
function editableRevision(store) {
  const { docs, topics, materials, schedule, settings } = store;
  return crypto.createHash('sha256').update(JSON.stringify({ docs, topics, materials, schedule, settings })).digest('hex');
}

// 保留模板、旧稿和所有可恢复快照里的图片。快照损坏时停止清理。
function collectMedia(store, extras, backups) {
  const sets = { media:new Set(), cover:new Set() };
  function scan(value) {
    if (typeof value === 'string') {
      for (const match of value.matchAll(/\/api\/(media|cover)\/([A-Za-z0-9._-]+)/g)) {
        sets[match[1]].add(match[2]);
        if (match[1]==='cover') sets.media.add(match[2]);
      }
    } else if (value && typeof value === 'object') {
      if (value.coverFile) {
        sets.cover.add(String(value.coverFile));
        sets.media.add(String(value.coverFile));
      }
      for (const item of Object.values(value)) scan(item);
    }
  }
  scan(store);
  for (const file of backups) {
    const snapshot = load(file, null);
    if (!Array.isArray(snapshot?.docs)) throw invalid('备份读取失败，已停止媒体清理', 409);
    scan(snapshot);
  }
  for (const item of extras || []) {
    scan(item);
    if (typeof item === 'string' && /^[A-Za-z0-9._-]+$/.test(item)) {
      sets.cover.add(item);
      sets.media.add(item);
    }
  }
  return sets;
}
module.exports = { load, save, invalid, checkCollections, mergeAi, publicStore, editableRevision, collectMedia, collections };
