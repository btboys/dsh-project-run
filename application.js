'use strict';

const fs = require('node:fs/promises');
const {execFile} = require('node:child_process');
const {isDeepStrictEqual, promisify} = require('node:util');
const path = require('node:path');
const {createRunner, matchExisting} = require('./runner');
const {collectFiles, discoverFrontend} = require('./discovery');
const {discoverSpring, springName} = require('./spring');
const {discoverIdea} = require('./idea');
const {createCompounds} = require('./compound');
const {normalizeCompound} = require('./compound-config');
const {redactLog} = require('./tools');
const execFileAsync = promisify(execFile);

async function listWorktrees(root) {
  const real = await fs.realpath(root);
  let paths = [real];
  try {
    const {stdout} = await execFileAsync('git', ['-C', real, 'worktree', 'list', '--porcelain'],
      {timeout: 5000, windowsHide: true, maxBuffer: 1024 * 1024});
    const parsed = stdout.split(/\r?\n/).filter(line => line.startsWith('worktree ')).map(line => line.slice(9));
    if (parsed.length) paths = parsed;
  } catch {}
  const existing = [];
  for (const item of paths) {
    try {
      const target = await fs.realpath(item);
      if ((await fs.stat(target)).isDirectory() && !existing.includes(target)) existing.push(target);
    } catch {}
  }
  return {worktrees: existing};
}

function defaultNames(rootReal, config, duplicateSpring) {
  const meta = config.metadata || {};
  if (meta.nameEdited === true) return null;
  if (config.kind === 'frontend' && typeof meta.script === 'string') {
    return {
      legacy: `${config.cwd} · ${meta.script}`,
      current: config.cwd === '.' ? meta.script : `${config.cwd} · ${meta.script}`,
    };
  }
  if (config.kind === 'spring' && typeof meta.mainClass === 'string' && typeof meta.moduleDir === 'string') {
    const label = meta.moduleDir === '.' ? path.basename(rootReal) : meta.moduleDir;
    const key = `${meta.moduleDir}\0${meta.mainClass.split('.').pop()}`;
    return {
      legacy: `${label} · ${meta.mainClass}`,
      current: springName(label, meta.mainClass, duplicateSpring && duplicateSpring.has(key)),
    };
  }
  return null;
}

function createApplication(storageDir) {
  const runner = createRunner(storageDir);
  const groups = createCompounds(runner);

  async function list(root) {
    const real = await fs.realpath(root);
    const result = await runner.list(real);
    return {...result, compoundRuns: groups.list(real, result.runs)};
  }

  function compoundOperation(root, op, id, input) {
    const saving = op === 'saveCompound';
    const persist = saving || op === 'removeCompound';
    return runner.withCompounds(root, persist, (real, compounds, configs) => {
      const index = compounds.findIndex(c => c.id === id);
      if (index < 0 && (!saving || id !== undefined)) throw new Error('找不到该启动组合。');
      const current = compounds[index];
      if (op === 'stopCompound') return groups.stop(real, current);
      if (op === 'startCompound') return groups.start(real, normalizeCompound(current, configs));
      if (op === 'restartCompound') return groups.restart(real, normalizeCompound(current, configs));

      const run = current && groups.list(real)[id];
      if (run && run.status !== 'stopped') throw new Error('请先停止组合再编辑或删除。');
      if (saving) {
        const compound = normalizeCompound(input, configs);
        if (current) compounds[index] = compound;
        else compounds.push(compound);
        if (current) groups.forget(real, id);
        return {saved: true, compound};
      }
      compounds.splice(index, 1);
      groups.forget(real, id);
      return {removed: id};
    });
  }

  async function scan(root) {
    const realRoot = await fs.realpath(root);
    const warnings = [];
    const files = await collectFiles(realRoot, warnings);
    const frontend = await discoverFrontend(realRoot, files, warnings);
    const spring = await discoverSpring(realRoot, files, warnings);
    const idea = await discoverIdea(realRoot, files, spring, warnings);
    // Imported IDEA settings win when IDEA and auto-discovery describe the same entry.
    const candidates = [...idea, ...spring, ...frontend];
    const automatic = candidates.filter(candidate => candidate.kind &&
      ['frontend', 'spring', 'idea'].includes(candidate.kind) &&
      candidate.command && candidate.issues.length === 0 && !candidate.requiresSelection);
    const merged = await runner.saveNew(realRoot, automatic);
    for (const error of merged.errors) {
      warnings.push(`无法自动保存配置 ${error.id || ''}：${error.message}`.trim());
    }
    const existing = await runner.list(realRoot);
    const springClasses = new Map();
    for (const item of [...candidates, ...existing.configs]) {
      const meta = item.metadata || {};
      if (item.kind !== 'spring' || typeof meta.mainClass !== 'string' || typeof meta.moduleDir !== 'string') continue;
      const key = `${meta.moduleDir}\0${meta.mainClass.split('.').pop()}`;
      if (!springClasses.has(key)) springClasses.set(key, new Set());
      springClasses.get(key).add(meta.mainClass);
    }
    const duplicateSpring = new Set([...springClasses].filter(([, classes]) => classes.size > 1).map(([key]) => key));
    for (const config of existing.configs) {
      const names = defaultNames(realRoot, config, duplicateSpring);
      if (!names || names.legacy === names.current || config.name !== names.legacy) continue;
      try { await runner.save(realRoot, {...config, name: names.current}); }
      catch (error) { warnings.push(`无法更新配置名称 ${config.id}：${error.message}`); }
    }
    const snapshot = await list(realRoot);
    for (const candidate of idea) {
      const saved = snapshot.configs.find(item => matchExisting(candidate, [item]));
      if (saved && ['command', 'args', 'cwd', 'env', 'issues'].some(key => !isDeepStrictEqual(saved[key], candidate[key]))) {
        warnings.push(`IDEA 配置「${candidate.name}」与本地设置不同，已保留本地配置。请核对后手动更新。`);
      }
    }
    return {
      ...snapshot,
      candidates: candidates.map(candidate => ({...candidate, saved: matchExisting(candidate, snapshot.configs)})),
      warnings,
      added: merged.added
    };
  }

  async function dispatch(root, request, filterLog) {
    if (!request || typeof request !== 'object' || typeof request.op !== 'string') {
      throw new Error('无效的运行配置请求。');
    }
    const op = request.op;
    const needId = () => {
      if (typeof request.id !== 'string' || !request.id) throw new Error('缺少配置 ID。');
      return request.id;
    };
    switch (op) {
      case 'list': return list(root);
      case 'worktrees': return listWorktrees(root);
      case 'saveCompound': return compoundOperation(root, op, request.compound?.id, request.compound);
      case 'removeCompound':
      case 'startCompound':
      case 'stopCompound':
      case 'restartCompound': return compoundOperation(root, op, needId());
      case 'scan': return scan(root);
      case 'save': return runner.save(root, request.config, request.patchExisting === true);
      case 'remove': return runner.remove(root, needId());
      case 'start': return runner.start(root, needId());
      case 'stop': return runner.stop(root, needId());
      case 'restart': return runner.restart(root, needId());
      case 'log': return runner.log(root, needId(), filterLog, request);
      case 'clearHistory': return runner.clearHistory(root, needId());
      case 'exportLog': {
        if (typeof request.historyId !== 'string' || !request.historyId) throw new Error('请选择要导出的运行记录。');
        const {text} = await runner.log(root, needId(), redactLog, request);
        return {text};
      }
      default: throw new Error(`不支持的运行配置操作：${op}`);
    }
  }

  return {dispatch, scan, dispose: async () => {
    await groups.dispose();
    await runner.dispose();
  }};
}

module.exports = {createApplication, matchExisting};
