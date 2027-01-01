'use strict';

const net = require('node:net');
const http = require('node:http');

function normalizeReadiness(value) {
  if (value == null) return null;
  const {type, timeoutMs = 30000, port, url, keyword} = value;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3600000) {
    throw new Error('就绪超时应为 1–3600000 毫秒的整数。');
  }
  switch (type) {
    case 'tcp':
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('就绪端口应为 1–65535 的整数。');
      return {type, port, timeoutMs};
    case 'http': {
      const parsed = typeof url === 'string' && url.length <= 4096 && URL.canParse(url) && new URL(url);
      if (!parsed || parsed.protocol !== 'http:' || parsed.username || parsed.password || parsed.hash ||
          !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) || parsed.port === '0') {
        throw new Error('就绪地址必须是无凭证的本机 HTTP 地址（localhost、127.0.0.1 或 [::1]）。');
      }
      return {type, url: parsed.href, timeoutMs};
    }
    case 'log':
      if (typeof keyword !== 'string' || !keyword.trim() || keyword.length > 1024 || keyword.includes('\0')) {
        throw new Error('就绪日志关键字不能为空或超过 1024 个字符。');
      }
      return {type, keyword, timeoutMs};
    default: throw new Error('无效的就绪检测方式。');
  }
}

function endpoint(check) {
  if (!check || check.type === 'log') return null;
  const url = check.type === 'http' ? new URL(check.url) : null;
  const host = url?.hostname === '[::1]' ? '::1' : '127.0.0.1';
  const port = url ? Number(url.port || 80) : check.port;
  return {host, port, key: `${host}:${port}`};
}

function portBusy({host, port}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({host, port});
    let settled = false;
    socket.once('connect', () => { settled = true; socket.destroy(); resolve(true); });
    socket.setTimeout(1000, () => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error(`无法检测端口 ${port}：检测超时`));
    });
    socket.once('error', error => {
      if (settled) return;
      settled = true;
      if (error.code === 'ECONNREFUSED') resolve(false);
      else reject(new Error(`无法检测端口 ${port}：${error.message}`));
    });
  });
}

async function assertPortFree(target) {
  if (await portBusy(target)) throw new Error(`端口 ${target.port} 已被占用，未启动新进程。`);
}

function monitorReadiness(run, check) {
  let pending, retry;
  const deadline = setTimeout(() => finish('failed', `就绪检测超时（${check.timeoutMs} 毫秒）。`), check.timeoutMs);
  function finish(state, error) {
    if (run.readiness !== 'starting') return;
    run.readiness = state;
    if (error) run.error = error;
    clearTimeout(deadline);
    clearTimeout(retry);
    pending?.destroy();
    run.cancelCheck = run.checkLog = null;
  }
  run.cancelCheck = () => finish(null);
  if (check.type === 'log') {
    // Only keep the overlap needed for a keyword split between chunks.
    const tails = {stdout: '', stderr: ''};
    run.checkLog = (chunk, stream) => {
      const text = tails[stream] + chunk;
      if (text.includes(check.keyword)) finish('ready');
      else tails[stream] = text.slice(Math.max(0, text.length - check.keyword.length + 1));
    };
    return;
  }
  const {host, port} = endpoint(check);
  const url = check.type === 'http' ? new URL(check.url) : null;
  function probe() {
    const attempt = url
      ? http.get({host, port, path: url.pathname + url.search, headers: {Host: url.host}, agent: false})
      : net.connect({host, port});
    pending = attempt;
    function result(ok) {
      if (pending !== attempt || run.readiness !== 'starting') return;
      pending = null;
      attempt.destroy();
      if (ok) finish('ready');
      else retry = setTimeout(probe, 150);
    }
    attempt.on('error', () => result(false));
    attempt.setTimeout(1000, () => result(false));
    if (url) attempt.once('response', response => {
      response.destroy();
      result(response.statusCode >= 200 && response.statusCode < 300);
    });
    else attempt.once('connect', () => result(true));
  }
  probe();
}

module.exports = {normalizeReadiness, endpoint, portBusy, assertPortFree, monitorReadiness};
