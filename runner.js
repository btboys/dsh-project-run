'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {createHash, randomUUID} = require('node:crypto');
const {StringDecoder} = require('node:string_decoder');
const {normalizeReadiness, endpoint, portBusy, assertPortFree, monitorReadiness} = require('./readiness');
const {ownsListener} = require('./ports');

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
  if (config.group !== undefined) {
    assertString(config.group, '分组', 80, true);
    config.group = config.group.trim();
    if (!config.group) delete config.group;
  }
  assertString(config.command ?? '', '启动命令', 4096, true);
  config.command = config.command ?? '';
  if (config.args === undefined) config.args = [];
  if (!Array.isArray(config.args) || config.args.length > MAX_ARGS) throw new Error('启动参数无效或过多。');
  config.args = config.args.map((arg, index) => {
    assertString(arg, `参数 ${index + 1}`, 8192, true);
    return arg;
  });
  config.env = normalizeEnv(config.env);
  if (config.readiness != null) config.readiness = normalizeReadiness(config.readiness);
  else delete config.readiness;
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

function matchExisting(candidate, configs) {
  const meta = candidate.metadata || {};
  return configs.some(existing => {
    if (existing.id === candidate.id) return true;
    const other = existing.metadata || {};
    if (candidate.kind === 'idea') {
      // Older IDs included the position in workspace.xml. Keep edited imports after reordering.
      return existing.kind === 'idea' && !!meta.sourceFile && !!meta.configName &&
        meta.sourceFile === other.sourceFile && meta.configName === other.configName &&
        meta.activeProfiles === other.activeProfiles && meta.moduleName === other.moduleName &&
        meta.mainClass === other.mainClass && meta.jvmOptions === other.jvmOptions && meta.programArgs === other.programArgs;
    }
    // A usable IDEA import covers automatic Spring discovery, never the reverse.
    if (candidate.kind === 'spring') {
      return (existing.kind === 'spring' || (existing.kind === 'idea' && existing.command && !existing.issues?.length)) &&
        !!meta.mainClass && !!meta.moduleDir && meta.mainClass === other.mainClass && meta.moduleDir === other.moduleDir;
    }
    return candidate.kind === 'frontend' && existing.kind === 'frontend' && !!meta.script &&
      meta.script === other.script && (meta.packageDir || candidate.cwd) === (other.packageDir || existing.cwd);
  });
}

function createRunner(storageDir, options = {}) {
  const graceMs = Number.isFinite(options.graceMs) ? Math.max(10, options.graceMs) : 1500;
  const runs = new Map();
  const reserved = new Set();
  const queues = new Map();
  let disposed;

  async function exclusive(root, fn) {
    const real = await rootOf(root);
    if (disposed) throw new Error('插件正在卸载，无法操作配置。');
    const previous = queues.get(real) || Promise.resolve();
    const next = previous.then(() => fn(real));
    const tail = next.then(() => {}, () => {});
    queues.set(real, tail);
    try { return await next; }
    finally { if (queues.get(real) === tail) queues.delete(real); }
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
    try {
      await fs.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, {mode: 0o600});
      await fs.rename(tmp, file);
    } catch (error) {
      await fs.unlink(tmp).catch(() => {});
      throw error;
    }
  }

  function summary(run) {
    return {
      id: run.id,
      runId: run.runId ?? null,
      readiness: run.readiness ?? null,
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

  function append(run, chunk, stream) {
    run.checkLog?.(chunk, stream);
    run.cursor += chunk.length;
    run.text += chunk;
    if (run.text.length > MAX_LOG) {
      let start = run.text.length - MAX_LOG + TRUNCATED.length;
      if (/[\uDC00-\uDFFF]/.test(run.text[start])) start++;
      run.text = TRUNCATED + run.text.slice(start);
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

  async function prepareStart(rootReal, config) {
    if (disposed) throw new Error('插件正在卸载，无法启动配置。');
    if (config.issues.length > 0) throw new Error('配置仍有未解决的识别问题，请先编辑确认。');
    if (!config.command.trim()) throw new Error('启动命令为空，请先补全配置。');
    const cwd = await normalizeCwd(rootReal, config.cwd);
    const cwdAbs = path.join(rootReal, cwd);
    let command = config.command;
    if (!path.isAbsolute(command) && command.includes('/')) {
      const resolved = path.resolve(cwdAbs, command);
      if (!inside(rootReal, resolved)) throw new Error('启动命令不能指向项目外部。');
      command = resolved;
    }
    const check = normalizeReadiness(config.readiness);
    return {cwdAbs, command, check, target: endpoint(check)};
  }

  async function checkPort(target) {
    if (reserved.has(target.key)) throw new Error(`端口 ${target.port} 已被其他运行配置占用。`);
    await assertPortFree(target);
  }

  async function startInternal(rootReal, config) {
    const current = runFor(rootReal, config.id);
    if (current && (current.status === 'running' || current.status === 'stopping')) {
      throw new Error('该配置已在运行，不能重复启动。');
    }
    const {cwdAbs, command, check, target} = await prepareStart(rootReal, config);
    if (target) await checkPort(target);
    if (disposed) throw new Error('插件正在卸载，无法启动配置。');
    const args = Array.isArray(config.args) ? config.args : [];
    const env = {...process.env, ...(config.env || {})};
    const run = {id: config.id, root: rootReal, status: 'running', text: '', child: null, pid: null,
      runId: randomUUID(), cursor: 0, readiness: check ? 'starting' : null, target,
      exitCode: null, signal: null, startedAt: Date.now(), endedAt: null, error: null,
      stopRequested: false, truncated: false, killTimer: null,
      launchEnv: config.env, launchArgs: args};
    const key = `${rootReal}\0${config.id}`;
    // Another project can start while we await the OS port check.
    if (target) {
      if (reserved.has(target.key)) throw new Error(`端口 ${target.port} 已被其他运行配置占用。`);
      reserved.add(target.key);
    }
    runs.set(key, run);
    let resolveDone;
    run.done = new Promise(resolve => { resolveDone = resolve; });
    try {
      run.child = spawn(command, args, {cwd: cwdAbs, env, shell: false, windowsHide: true,
        detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe']});
    } catch (error) {
      if (target) reserved.delete(target.key);
      if (check) run.readiness = 'failed';
      run.status = 'failed';
      run.error = error.message;
      run.endedAt = Date.now();
      resolveDone();
      return summary(run);
    }
    run.pid = run.child.pid ?? null;
    if (check) monitorReadiness(run, check);
    const stdout = new StringDecoder('utf8'), stderr = new StringDecoder('utf8');
    run.child.stdout.on('data', chunk => append(run, stdout.write(chunk), 'stdout'));
    run.child.stderr.on('data', chunk => append(run, stderr.write(chunk), 'stderr'));
    let settled = false;
    const finish = (code, signal, error) => {
      if (settled) return;
      settled = true;
      if (target) reserved.delete(target.key);
      const earlyExit = run.readiness === 'starting';
      run.cancelCheck?.();
      if (check && !run.stopRequested) {
        if (earlyExit || error) {
          run.readiness = 'failed';
          run.error = '进程在就绪前退出。';
        } else if (run.readiness === 'ready') run.readiness = null;
      }
      if (run.killTimer) clearTimeout(run.killTimer);
      append(run, stdout.end() + stderr.end());
      run.exitCode = code ?? null;
      run.signal = signal ?? null;
      if (error) { run.status = 'failed'; run.error = error.message; }
      else if (run.stopRequested) run.status = 'stopped';
      else if (run.readiness === 'failed') run.status = 'failed';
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
      run.cancelCheck?.();
      run.readiness = null;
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

  async function saveInternal(rootReal, input, patchExisting) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('配置格式无效。');
    const data = await load(rootReal);
    if (patchExisting) {
      const previous = data.configs.find(item => item.id === input.id);
      if (!previous) throw new Error('找不到该启动配置。');
      input = {...previous, ...input};
    }
    const cwd = await normalizeCwd(rootReal, input.cwd);
    const config = normalizeConfig(rootReal, input, cwd);
    const index = data.configs.findIndex(existing => existing.id === config.id);
    if (index >= 0) {
      const previous = data.configs[index];
      if (config.name !== previous.name) {
        const meta = config.metadata && typeof config.metadata === 'object' && !Array.isArray(config.metadata)
          ? config.metadata : {};
        config.metadata = {...meta, nameEdited: true};
      }
      data.configs[index] = config;
    } else data.configs.push(config);
    await write(rootReal, data);
    return {saved: true, config: clone(config)};
  }

  async function listRaw(root) {
    const rootReal = await rootOf(root);
    const data = await load(rootReal);
    const configs = data.configs.map(clone);
    const runList = Object.create(null);
    for (const config of configs) {
      const run = runFor(rootReal, config.id);
      runList[config.id] = summary(run || {id: config.id, status: 'idle'});
    }
    return {rootReal, data, configs, runList};
  }

  async function list(root) {
    const {configs, runList, data} = await listRaw(root);
    return {configs, runs: runList, compounds: data.compounds ?? []};
  }

  async function withCompounds(root, persist, fn) {
    return exclusive(root, async real => {
      const data = await load(real);
      data.compounds ??= [];
      if (!Array.isArray(data.compounds)) throw new Error('组合配置损坏。');
      const result = await fn(real, data.compounds, data.configs);
      if (persist) await write(real, data);
      return result;
    });
  }

  async function save(root, config, patchExisting = false) {
    return exclusive(root, rootReal => saveInternal(rootReal, config, patchExisting));
  }

  async function saveNew(root, configs) {
    return exclusive(root, async rootReal => {
      if (!Array.isArray(configs)) throw new Error('configs 必须是数组。');
      const added = [], skipped = [], errors = [];
      const data = await load(rootReal);
      for (const input of configs) {
        let config;
        try {
          const cwd = await normalizeCwd(rootReal, input?.cwd);
          config = normalizeConfig(rootReal, input, cwd);
        } catch (error) {
          errors.push({id: input?.id, message: error.message});
          continue;
        }
        if (matchExisting(config, data.configs)) {
          skipped.push(config.id);
          continue;
        }
        data.configs.push(config);
        added.push(config.id);
      }
      if (added.length) await write(rootReal, data);
      return {added, skipped, errors};
    });
  }

  async function remove(root, id) {
    return exclusive(root, async rootReal => {
      const run = runFor(rootReal, id);
      if (run && ['running', 'stopping'].includes(run.status)) throw new Error('配置正在运行，请先停止再删除。');
      const data = await load(rootReal);
      const index = data.configs.findIndex(existing => existing.id === id);
      if (index < 0) throw new Error('找不到该启动配置。');
      const reference = data.compounds?.find(c => c.members.some(m => m.id === id));
      if (reference) throw new Error(`请先从组合「${reference.name}」移除此配置。`);
      data.configs.splice(index, 1);
      await write(rootReal, data);
      runs.delete(`${rootReal}\0${id}`);
      return {removed: id};
    });
  }

  async function startIfIdle(root, id) {
    return exclusive(root, async rootReal => {
      const current = runFor(rootReal, id);
      if (current && ['running', 'stopping'].includes(current.status)) return {started: false, run: summary(current)};
      const data = await load(rootReal);
      const config = data.configs.find(existing => existing.id === id);
      if (!config) throw new Error('找不到该启动配置。');
      return {started: true, run: await startInternal(rootReal, config)};
    });
  }

  async function start(root, id) {
    const {started, run} = await startIfIdle(root, id);
    if (!started) throw new Error('该配置已在运行，不能重复启动。');
    return run;
  }

  async function stopOwned(root, id, runId) {
    return exclusive(root, rootReal => runId && runFor(rootReal, id)?.runId === runId
      ? stopInternal(rootReal, id) : null);
  }

  async function stop(root, id) {
    return exclusive(root, rootReal => stopInternal(rootReal, id));
  }

  async function restart(root, id) {
    return exclusive(root, async rootReal => {
      const data = await load(rootReal);
      const config = data.configs.find(existing => existing.id === id);
      if (!config) throw new Error('找不到该启动配置。');
      const current = runFor(rootReal, id);
      if (current?.status === 'running') {
        const {command, target} = await prepareStart(rootReal, config);
        if (target) {
          const sameTarget = current.target?.key === target.key;
          if (reserved.has(target.key) && !sameTarget) {
            throw new Error(`端口 ${target.port} 已被其他运行配置占用。`);
          }
          // The old process itself may hold the new readiness port; stopping it frees the port.
          if (await portBusy(target) && !(await ownsListener(current, target))) {
            throw new Error(`端口 ${target.port} 已被占用，未启动新进程。`);
          }
        }
        if (path.isAbsolute(command)) {
          const executable = await fs.stat(command).catch(() => null);
          if (!executable?.isFile()) throw new Error('启动文件不可用，未停止原进程。');
          await fs.access(command, fs.constants.X_OK);
        }
      }
      const stopped = await stopInternal(rootReal, id);
      if (stopped.status === 'stopping') throw new Error('原进程停止超时，未启动新进程。');
      // Recheck the working directory after waiting for shutdown.
      return startInternal(rootReal, config);
    });
  }

  async function log(root, id, filterText, {runId, cursor} = {}) {
    const rootReal = await rootOf(root);
    const data = await load(rootReal);
    if (!data.configs.some(existing => existing.id === id)) throw new Error('找不到该启动配置。');
    const run = runFor(rootReal, id);
    if (!run) return {...summary({id, status: 'idle'}), text: '', cursor: 0, reset: true};
    // Absolute UTF-16 offsets exclude the synthetic truncation marker.
    const offset = Number.isSafeInteger(cursor) ? run.text.length - (run.cursor - cursor) : -1;
    const reset = !!filterText || runId !== run.runId || offset < (run.truncated ? TRUNCATED.length : 0)
      || offset > run.text.length || /[\uDC00-\uDFFF]/.test(run.text[offset]);
    const text = filterText ? filterText(run.text, run.launchEnv, run.launchArgs) : run.text.slice(reset ? 0 : offset);
    return {...summary(run), cursor: run.cursor, reset, text};
  }

  function dispose() {
    return disposed ??= Promise.all(queues.values()).then(async () => {
      const active = [];
      for (const run of runs.values()) {
        if (run.status === 'stopping') signalTree(run, 'SIGKILL');
        if (run.status === 'running' || run.status === 'stopping') {
          active.push(stopInternal(run.root, run.id));
        }
      }
      await Promise.all(active);
    });
  }

  return {list, save, saveNew, remove, start, startIfIdle, stop, stopOwned, restart, log, dispose, withCompounds};
}

module.exports = {createRunner, normalizeConfig, normalizeCwd, matchExisting};
