'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {createRunner} = require('./runner');
const {collectFiles, discoverFrontend} = require('./discovery');
const {discoverSpring, springName} = require('./spring');
const {discoverIdea} = require('./idea');

function matchExisting(candidate, configs) {
  if (configs.some(config => config.id === candidate.id)) return true;
  if (candidate.kind === 'frontend' && candidate.metadata && candidate.metadata.script) {
    return configs.some(config => config.kind === 'frontend' && config.cwd === candidate.cwd &&
      config.metadata && config.metadata.script === candidate.metadata.script);
  }
  if (['spring', 'idea'].includes(candidate.kind) && candidate.metadata &&
      candidate.metadata.mainClass && candidate.metadata.moduleDir) {
    return configs.some(config => ['spring', 'idea'].includes(config.kind) && config.metadata &&
      config.metadata.mainClass === candidate.metadata.mainClass &&
      config.metadata.moduleDir === candidate.metadata.moduleDir);
  }
  return false;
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
    const {configs, runs} = await runner.list(realRoot);
    return {
      configs,
      runs,
      candidates: candidates.map(candidate => ({...candidate, saved: matchExisting(candidate, configs)})),
      warnings,
      added: merged.added
    };
  }

  async function dispatch(root, request) {
    if (!request || typeof request !== 'object' || typeof request.op !== 'string') {
      throw new Error('无效的运行配置请求。');
    }
    const op = request.op;
    const needId = () => {
      if (typeof request.id !== 'string' || !request.id) throw new Error('缺少配置 ID。');
      return request.id;
    };
    switch (op) {
      case 'list': return runner.list(root);
      case 'scan': return scan(root);
      case 'save': return runner.save(root, request.config);
      case 'remove': return runner.remove(root, needId());
      case 'start': return runner.start(root, needId());
      case 'stop': return runner.stop(root, needId());
      case 'restart': return runner.restart(root, needId());
      case 'log': return runner.log(root, needId());
      default: throw new Error(`不支持的运行配置操作：${op}`);
    }
  }

  return {dispatch, scan, dispose: () => runner.dispose()};
}

module.exports = {createApplication, matchExisting};
