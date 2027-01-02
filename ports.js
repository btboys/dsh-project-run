'use strict';

const fs = require('node:fs/promises');
const {execFile} = require('node:child_process');

function run(file, args, timeout = 3000) {
  return new Promise((resolve, reject) => {
    execFile(file, args, {windowsHide: true, timeout, maxBuffer: 1024 * 1024}, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout));
    });
  });
}

function hostOf(name) {
  if (name.startsWith('[')) {
    const end = name.indexOf(']');
    return end > 0 ? name.slice(1, end) : name;
  }
  const index = name.lastIndexOf(':');
  return index > 0 ? name.slice(0, index) : name;
}

function parseLsofListeners(text) {
  const listeners = [];
  let pid = null;
  for (const line of String(text).split(/\r?\n/)) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && Number.isInteger(pid) && pid > 0) {
      listeners.push({pid, address: hostOf(line.slice(1))});
    }
  }
  return listeners;
}

function parsePsPgids(text) {
  const map = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const [pid, pgid] = line.trim().split(/\s+/).map(Number);
    if (Number.isInteger(pid) && Number.isInteger(pgid)) map.set(pid, pgid);
  }
  return map;
}

function parseNetstatListeners(text) {
  const listeners = [];
  for (const line of String(text).split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5 || !/^TCP/i.test(cols[0])) continue;
    const local = cols[1];
    const port = Number(local.slice(local.lastIndexOf(':') + 1));
    const pid = Number(cols[cols.length - 1]);
    const listening = /^LISTEN/i.test(cols[3]) || /:0$/.test(cols[2]);
    if (!Number.isInteger(port) || !Number.isInteger(pid) || !listening) continue;
    listeners.push({pid, port, address: hostOf(local)});
  }
  return listeners;
}

function parseParents(text) {
  const map = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number);
    if (Number.isInteger(pid) && Number.isInteger(parent)) map.set(pid, parent);
  }
  return map;
}

function canonicalHost(host) {
  let value = String(host || '').trim().toLowerCase();
  if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
  if (value.startsWith('::ffff:')) value = value.slice(7);
  if (!value.includes(':')) return value;
  const halves = value.split('::');
  let groups;
  if (halves.length === 2) {
    const left = halves[0] ? halves[0].split(':') : [];
    const right = halves[1] ? halves[1].split(':') : [];
    groups = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  } else groups = value.split(':');
  return groups.map(group => parseInt(group || '0', 16).toString(16)).join(':');
}

// A listener bound to address blocks binding host when the addresses overlap.
function occupies(address, host) {
  const bound = canonicalHost(address);
  if (!bound || bound === '*' || bound === '0.0.0.0' || bound === '0:0:0:0:0:0:0:0') return true;
  return bound === canonicalHost(host);
}

function procHost(hex, v6) {
  if (!v6) {
    const bytes = [];
    for (let i = 6; i >= 0; i -= 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
    return bytes.join('.');
  }
  const bytes = [];
  for (let word = 0; word < 4; word++) {
    const chunk = hex.slice(word * 8, word * 8 + 8);
    for (let i = 6; i >= 0; i -= 2) bytes.push(parseInt(chunk.slice(i, i + 2), 16));
  }
  if (bytes.slice(0, 10).every(byte => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff) return bytes.slice(12).join('.');
  const groups = [];
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16));
  return groups.join(':');
}

async function linuxListeners(port) {
  const pending = [];
  for (const [file, v6] of [['/proc/net/tcp', false], ['/proc/net/tcp6', true]]) {
    let text;
    try { text = await fs.readFile(file, 'utf8'); } catch { continue; }
    for (const line of text.split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 10 || cols[3] !== '0A' || cols[9] === '0') continue;
      const [addressHex, portHex] = cols[1].split(':');
      if (parseInt(portHex, 16) !== port) continue;
      pending.push({inode: cols[9], address: procHost(addressHex, v6), pid: null});
    }
  }
  if (!pending.length) return [];
  const wanted = new Map();
  for (const item of pending) {
    if (!wanted.has(item.inode)) wanted.set(item.inode, []);
    wanted.get(item.inode).push(item);
  }
  let entries;
  try { entries = await fs.readdir('/proc'); } catch { return []; }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    let fds;
    try { fds = await fs.readdir(`/proc/${entry}/fd`); } catch { continue; }
    for (const fd of fds) {
      let target;
      try { target = await fs.readlink(`/proc/${entry}/fd/${fd}`); } catch { continue; }
      const match = /^socket:\[(\d+)\]$/.exec(target);
      if (!match || !wanted.has(match[1])) continue;
      for (const item of wanted.get(match[1])) if (!item.pid) item.pid = Number(entry);
    }
  }
  return pending.filter(item => item.pid).map(({pid, address}) => ({pid, address}));
}

async function listeners(port) {
  if (process.platform === 'win32') {
    return parseNetstatListeners(await run('netstat.exe', ['-ano']))
      .filter(item => item.port === port).map(({pid, address}) => ({pid, address}));
  }
  try {
    return parseLsofListeners(await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpn']));
  } catch (error) {
    if (error.code === 1) return [];
    if (error.code === 'ENOENT' && process.platform === 'linux') return linuxListeners(port);
    throw error;
  }
}

async function windowsParents() {
  // PowerShell cold start can exceed the default 3s lookup timeout.
  const text = await run('powershell.exe', ['-NoProfile', '-Command',
    "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1}' -f $_.ProcessId, $_.ParentProcessId }"], 20000);
  return parseParents(text);
}

// True only when every listener on target's address belongs to the old run's process tree.
async function ownsListener(run, target) {
  if (!run?.pid) return false;
  const {port, host} = typeof target === 'number' ? {port: target, host: '127.0.0.1'} : target;
  try {
    const matching = (await listeners(port)).filter(item => occupies(item.address, host));
    const pids = [...new Set(matching.map(item => item.pid))];
    if (!pids.length) return false;
    if (process.platform === 'win32') {
      const parents = await windowsParents();
      const owned = pid => {
        let current = pid;
        for (let depth = 0; depth < 64 && Number.isInteger(current) && current > 0; depth++) {
          if (current === run.pid) return true;
          current = parents.get(current);
        }
        return false;
      };
      return pids.every(owned);
    }
    if (pids.every(pid => pid === run.pid)) return true;
    const pgids = parsePsPgids(await run('ps', ['-o', 'pid=,pgid=', '-p', pids.join(',')]));
    return pids.every(pid => pid === run.pid || pgids.get(pid) === run.pid);
  } catch {
    return false;
  }
}

module.exports = {ownsListener, occupies, canonicalHost, parseLsofListeners, parsePsPgids, parseNetstatListeners, parseParents};
