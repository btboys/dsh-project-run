'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {createHash, randomUUID} = require('node:crypto');
const {StringDecoder} = require('node:string_decoder');

const MAX_LOG = 128 * 1024;
const MAX_ARGS = 1000;
const TRUNCATED = '…[较早日志已截断]…\n';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function delay(ms) {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    if (timer.unref) timer.unref();
  });
}

function inside(base, target) {
  const rel = path.relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function assertString(value, label, max = 8192, allowEmpty = false) {
  if (typeof value !== 'string') throw new Error(`${label} 必须是字符串。`);
  if (!allowEmpty && !value.trim()) throw new Error(`${label} 不能为空。`);
  if (value.length > max) throw new Error(`${label} 超过长度上限。`);
  if (value.includes('\0')) throw new Error(`${label} 不能包含空字符。`);
}

function normalizeIssues(config) {
  if (config.issues === undefined) return [];
  if (!Array.isArray(config.issues) || config.issues.some(item => typeof item !== 'string')) {
    throw new Error('issues 必须是字符串数组。');
  }
  return [...config.issues];
}

function normalizeEnv(env) {
  if (env === undefined) return {};
  if (!env || typeof env !== 'object' || Array.isArray(env)) throw new Error('env 必须是键值对象。');
  const keys = Object.keys(env);
  if (keys.length > 500) throw new Error('环境变量数量超过上限。');
  const out = {};
  for (const key of keys) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`环境变量名无效：${key}`);
    assertString(env[key], `环境变量 ${key}`, 32768, true);
    out[key] = env[key];
  }
  return out;
}

async function normalizeCwd(rootReal, value) {
  if (value === undefined || value === null || value === '') value = '.';
  if (typeof value !== 'string' || value.includes('\0')) throw new Error('工作目录无效。');
  if (path.isAbsolute(value)) throw new Error('工作目录应为项目内的相对路径。');
  const lexical = path.resolve(rootReal, value);
  if (!inside(rootReal, lexical)) throw new Error('工作目录必须位于当前项目内。');
  let real;
  try { real = await fs.realpath(lexical); }
  catch (error) { throw new Error(`工作目录不可用：${value}（${error.code || error.message}）`); }
  if (!inside(rootReal, real)) throw new Error('工作目录不能通过符号链接指向项目外部。');
  const stat = await fs.stat(real);
  if (!stat.isDirectory()) throw new Error(`工作目录不是目录：${value}`);
  const rel = path.relative(rootReal, real);
  return (rel ? rel.split(path.sep).join('/') : '.');
}

function normalizeConfig(rootReal, input, cwd) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('配置格式无效。');
  const config = clone(input);
  if (config.id === undefined) config.id = `config-${randomUUID()}`;
  if (typeof config.id !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(config.id)) {
    throw new Error('配置 ID 只能包含字母、数字、点、下划线和短横线。');
  }
  assertString(config.name, '配置名称', 200);
  config.name = config.name.trim();
  assertString(config.command ?? '', '启动命令', 4096, true);
  config.command = config.command ?? '';
  if (config.args === undefined) config.args = [];
  if (!Array.isArray(config.args) || config.args.length > MAX_ARGS) throw new Error('启动参数无效或过多。');
  config.args = config.args.map((arg, index) => {
    assertString(arg, `参数 ${index + 1}`, 8192, true);
    return arg;
  });
  config.env = normalizeEnv(config.env);
  config.issues = normalizeIssues(config);
  if (config.kind !== undefined) assertString(config.kind, '配置类型', 32);
  config.cwd = cwd;
  delete config.requiresSelection;
  delete config.saved;
  if (config.notes !== undefined && (!Array.isArray(config.notes) || config.notes.some(n => typeof n !== 'string'))) {
    throw new Error('notes 必须是字符串数组。');
  }
  return config;
}

function createRunner(storageDir, options = {}) {
  const graceMs = Number.isFinite(options.graceMs) ? Math.max(10, options.graceMs) : 1500;
  const runs = new Map();
  let queue = Promise.resolve();
  let disposed = false;

  function exclusive(fn) {
    const next = queue.then(fn, fn);
    queue = next.then(() => undefined, () => undefined);
    return next;
  }

  async function rootOf(root) {
    if (typeof root !== 'string' || !root) throw new Error('缺少项目目录。');
    let real;
    try { real = await fs.realpath(root); }
    catch (error) { throw new Error(`项目目录不可用：${error.code || error.message}`); }
    const stat = await fs.stat(real);
    if (!stat.isDirectory()) throw new Error('项目目录不是目录。');
    return real;
  }

  function storePath(rootReal) {
    const key = createHash('sha256').update(rootReal).digest('hex');
    return {key, file: path.join(storageDir, 'projects', `${key}.json`)};
  }

  async function load(rootReal) {
    const {file} = storePath(rootReal);
    let raw;
    try { raw = await fs.readFile(file, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return {root: rootReal, configs: []};
      throw error;
    }
    let data;
    try { data = JSON.parse(raw); }
    catch { throw new Error('本地启动配置文件损坏，未覆盖原文件。'); }
    if (!data || data.root !== rootReal || !Array.isArray(data.configs)) {
      throw new Error('本地启动配置与当前项目不匹配，未覆盖原文件。');
    }
    return data;
  }

  async function write(rootReal, data) {
    const {file, key} = storePath(rootReal);
    const dir = path.dirname(file);
    await fs.mkdir(dir, {recursive: true, mode: 0o700});
    const tmp = path.join(dir, `.${key}-${process.pid}-${randomUUID()}.tmp`);
    await fs.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, {mode: 0o600});
    await fs.rename(tmp, file);
  }

  function summary(run) {
    return {
      id: run.id,
      status: run.status,
      pid: run.pid ?? null,
      exitCode: run.exitCode ?? null,
      signal: run.signal ?? null,
      startedAt: run.startedAt ?? null,
      endedAt: run.endedAt ?? null,
      error: run.error ?? null,
      truncated: run.truncated ?? false
    };
  }

  function runFor(rootReal, id, create = false) {
    const key = `${rootReal}\0${id}`;
    let run = runs.get(key);
    if (!run && create) {
      run = {id, root: rootReal, status: 'idle', text: '', child: null, pid: null,
        exitCode: null, signal: null, startedAt: null, endedAt: null, error: null,
        stopRequested: false, truncated: false, done: Promise.resolve()};
      runs.set(key, run);
    }
    return run;
  }

  function append(run, chunk) {
    run.text += chunk;
    if (run.text.length > MAX_LOG) {
      run.text = TRUNCATED + run.text.slice(run.text.length - MAX_LOG + TRUNCATED.length);
      run.truncated = true;
    }
  }

  function signalTree(run, signal) {
    if (!run.pid) return;
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(run.pid), '/T', '/F'], {stdio: 'ignore', windowsHide: true});
      } else {
        process.kill(-run.pid, signal);
      }
    } catch (error) {
      if (error.code !== 'ESRCH') {
        try {
          if (process.platform !== 'win32') process.kill(run.pid, signal);
        } catch (inner) { if (inner.code !== 'ESRCH') run.error = inner.message; }
      }
    }
  }

  function signalLeader(run, signal) {
    if (!run.pid) return;
    if (process.platform === 'win32') { signalTree(run, signal); return; }
    try { process.kill(run.pid, signal); }
    catch (error) { if (error.code !== 'ESRCH') run.error = error.message; }
  }

  async function startInternal(rootReal, config) {
    if (disposed) throw new Error('插件正在卸载，无法启动配置。');
    if (config.issues.length > 0) throw new Error('配置仍有未解决的识别问题，请先编辑确认。');
    if (!config.command.trim()) throw new Error('启动命令为空，请先补全配置。');
    runFor(rootReal, config.id);
    const current = runs.get(`${rootReal}\0${config.id}`);
    if (current && (current.status === 'running' || current.status === 'stopping')) {
      throw new Error('该配置已在运行，不能重复启动。');
    }
    const cwd = await normalizeCwd(rootReal, config.cwd);
    const cwdAbs = path.join(rootReal, cwd);
    let command = config.command;
    if (!path.isAbsolute(command) && command.includes('/')) {
      const resolved = path.resolve(cwdAbs, command);
      if (!inside(rootReal, resolved)) throw new Error('启动命令不能指向项目外部。');
      command = resolved;
    } else if (path.isAbsolute(command)) {
      // Absolute executables (for example a chosen JDK) are allowed.
    }
    if (disposed) throw new Error('插件正在卸载，无法启动配置。');
    const args = Array.isArray(config.args) ? config.args : [];
    const env = {...process.env, ...(config.env || {})};
    const run = {id: config.id, root: rootReal, status: 'running', text: '', child: null, pid: null,
      exitCode: null, signal: null, startedAt: Date.now(), endedAt: null, error: null,
      stopRequested: false, truncated: false, killTimer: null};
    const key = `${rootReal}\0${config.id}`;
    runs.set(key, run);
    let resolveDone;
    run.done = new Promise(resolve => { resolveDone = resolve; });
    try {
      run.child = spawn(command, args, {cwd: cwdAbs, env, shell: false, windowsHide: true,
        detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe']});
    } catch (error) {
      run.status = 'failed';
      run.error = error.message;
      run.endedAt = Date.now();
      resolveDone();
      return summary(run);
    }
    run.pid = run.child.pid ?? null;
    const stdout = new StringDecoder('utf8'), stderr = new StringDecoder('utf8');
    run.child.stdout.on('data', chunk => append(run, stdout.write(chunk)));
    run.child.stderr.on('data', chunk => append(run, stderr.write(chunk)));
    let settled = false;
    const finish = (code, signal, error) => {
      if (settled) return;
      settled = true;
      if (run.killTimer) clearTimeout(run.killTimer);
      append(run, stdout.end() + stderr.end());
      run.exitCode = code ?? null;
      run.signal = signal ?? null;
      if (error) { run.status = 'failed'; run.error = error.message; }
      else if (run.stopRequested) run.status = 'stopped';
      else if (code === 0) run.status = 'exited';
      else run.status = 'failed';
      // Give the leader a chance to forward SIGTERM, then force any remaining group members.
      if (run.stopRequested && process.platform !== 'win32' && run.pid) {
        try { process.kill(-run.pid, 'SIGKILL'); } catch {}
      }
      run.endedAt = Date.now();
      resolveDone();
    };
    run.child.once('error', error => finish(null, null, error));
    run.child.once('close', (code, signal) => finish(code, signal, null));
    await new Promise(resolve => {
      run.child.once('spawn', resolve);
      run.child.once('error', resolve);
    });
    return summary(run);
  }

  async function stopInternal(rootReal, id) {
    const run = runFor(rootReal, id);
    if (!run || !['running', 'stopping'].includes(run.status)) return run ? summary(run) : {id, status: 'idle'};
    if (run.status === 'running') {
      run.status = 'stopping';
      run.stopRequested = true;
      signalLeader(run, 'SIGTERM');
      run.killTimer = setTimeout(() => {
        if (run.status === 'stopping') signalTree(run, 'SIGKILL');
      }, graceMs);
      if (run.killTimer.unref) run.killTimer.unref();
    }
    await Promise.race([run.done, delay(graceMs + 1500)]);
    return summary(run);
  }

  async function saveInternal(rootReal, input, mergeOnly = false) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('配置格式无效。');
    const data = await load(rootReal);
    const cwd = await normalizeCwd(rootReal, input.cwd);
    const config = normalizeConfig(rootReal, input, cwd);
    if (mergeOnly && data.configs.some(existing => existing.id === config.id)) {
      return {saved: false, config: clone(data.configs.find(existing => existing.id === config.id))};
    }
    if (mergeOnly) {
      const key = candidateKey(config);
      if (key && data.configs.some(existing => candidateKey(existing) === key)) {
        return {saved: false, config: null};
      }
    }
    const index = data.configs.findIndex(existing => existing.id === config.id);
    if (index >= 0) {
      const previous = data.configs[index];
      if (!mergeOnly && config.name !== previous.name) {
        const meta = config.metadata && typeof config.metadata === 'object' && !Array.isArray(config.metadata)
          ? config.metadata : {};
        config.metadata = {...meta, nameEdited: true};
      }
      data.configs[index] = config;
    } else data.configs.push(config);
    await write(rootReal, data);
    return {saved: true, config: clone(config)};
  }

  function candidateKey(config) {
    if (['spring', 'idea'].includes(config.kind) && config.metadata &&
        typeof config.metadata.mainClass === 'string' && typeof config.metadata.moduleDir === 'string') {
      return `java\0${config.metadata.moduleDir}\0${config.metadata.mainClass}`;
    }
    if (config.kind === 'frontend' && config.metadata && config.metadata.packageDir && config.metadata.script) {
      return `frontend\0${config.metadata.packageDir}\0${config.metadata.script}`;
    }
    return null;
  }

  async function listRaw(root) {
    const rootReal = await rootOf(root);
    const data = await load(rootReal);
    const configs = data.configs.map(clone);
    const runList = {};
    for (const config of configs) {
      const run = runFor(rootReal, config.id);
      runList[config.id] = run ? summary(run) : {id: config.id, status: 'idle', pid: null, exitCode: null,
        signal: null, startedAt: null, endedAt: null, error: null, truncated: false};
    }
    return {rootReal, data, configs, runList};
  }

  async function list(root) {
    const {configs, runList} = await listRaw(root);
    return {configs, runs: runList};
  }

  async function save(root, config) {
    return exclusive(async () => {
      const rootReal = await rootOf(root);
      return saveInternal(rootReal, config);
    });
  }

  async function saveNew(root, configs) {
    return exclusive(async () => {
      if (!Array.isArray(configs)) throw new Error('configs 必须是数组。');
      const rootReal = await rootOf(root);
      const added = [], skipped = [], errors = [];
      for (const config of configs) {
        try {
          const result = await saveInternal(rootReal, config, true);
          if (result.saved) added.push(result.config.id);
          else skipped.push(config && config.id);
        } catch (error) { errors.push({id: config && config.id, message: error.message}); }
      }
      return {added, skipped, errors};
    });
  }

  async function remove(root, id) {
    return exclusive(async () => {
      const rootReal = await rootOf(root);
      const run = runFor(rootReal, id);
      if (run && ['running', 'stopping'].includes(run.status)) throw new Error('配置正在运行，请先停止再删除。');
      const data = await load(rootReal);
      const index = data.configs.findIndex(existing => existing.id === id);
      if (index < 0) throw new Error('找不到该启动配置。');
      data.configs.splice(index, 1);
      await write(rootReal, data);
      runs.delete(`${rootReal}\0${id}`);
      return {removed: id};
    });
  }

  async function start(root, id) {
    return exclusive(async () => {
      const rootReal = await rootOf(root);
      const data = await load(rootReal);
      const config = data.configs.find(existing => existing.id === id);
      if (!config) throw new Error('找不到该启动配置。');
      return startInternal(rootReal, config);
    });
  }

  async function stop(root, id) {
    return exclusive(async () => {
      const rootReal = await rootOf(root);
      return stopInternal(rootReal, id);
    });
  }

  async function restart(root, id) {
    return exclusive(async () => {
      const rootReal = await rootOf(root);
      await stopInternal(rootReal, id);
      const data = await load(rootReal);
      const config = data.configs.find(existing => existing.id === id);
      if (!config) throw new Error('找不到该启动配置。');
      return startInternal(rootReal, config);
    });
  }

  async function log(root, id) {
    const rootReal = await rootOf(root);
    const data = await load(rootReal);
    if (!data.configs.some(existing => existing.id === id)) throw new Error('找不到该启动配置。');
    const run = runFor(rootReal, id);
    if (!run) return {id, text: '', status: 'idle', pid: null, exitCode: null, signal: null,
      startedAt: null, endedAt: null, error: null, truncated: false};
    return {...summary(run), text: run.text};
  }

  async function dispose() {
    if (disposed) return;
    disposed = true;
    await exclusive(async () => {
      const active = [];
      for (const run of runs.values()) {
        if (['running', 'stopping'].includes(run.status)) {
          run.stopRequested = true;
          run.status = 'stopping';
          signalLeader(run, 'SIGTERM');
          const timer = setTimeout(() => signalTree(run, 'SIGKILL'), graceMs);
          if (timer.unref) timer.unref();
          active.push(run.done);
        }
      }
      await Promise.race([Promise.all(active), delay(graceMs + 1000)]);
    });
  }

  return {list, save, saveNew, remove, start, stop, restart, log, dispose};
}

module.exports = {createRunner, normalizeConfig, normalizeCwd};
