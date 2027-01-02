'use strict';

const fs = require('node:fs/promises');
const path = require('node:path').win32;

const batch = /\.(cmd|bat)$/i;
const isFile = file => fs.stat(file).then(stat => stat.isFile(), () => false);

// Windows passes only one case-insensitive version of each key to the child.
function windowsEnv(...sources) {
  const entries = new Map();
  for (const source of sources) {
    for (const [key, value] of Object.entries(source)) entries.set(key.toUpperCase(), [key, value]);
  }
  return Object.fromEntries(entries.values());
}

async function windowsLaunch(command, args, env, cwd, exists = isFile) {
  const explicit = path.isAbsolute(command);
  const extension = path.extname(command);
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH');
  const dirs = explicit ? [''] : (env[pathKey] || '').split(';').filter(Boolean);
  const suffixes = extension ? [''] : ['.exe', '.com', '.cmd', '.bat'];
  let file;
  // Resolve PATH before invoking cmd; never let it search the project for a bare command.
  for (const dir of dirs) {
    const base = explicit ? command : path.resolve(cwd, dir.replace(/^"(.*)"$/, '$1'), command);
    for (const suffix of suffixes) {
      if (await exists(base + suffix)) { file = base + suffix; break; }
    }
    if (file) break;
  }
  if (!file && (batch.test(command) || (explicit && !extension))) throw new Error('启动文件不可用，未停止原进程。');
  file ||= command;
  if (!batch.test(file)) return {command: file, args, file};

  // Batch files cross a second parser (%* forwarding). Reject ambiguous input instead of escaping twice.
  const words = [file, ...args];
  if (words.some(word => /[\x00-\x1f"%!^&|<>]/.test(word) || word.endsWith('\\'))) {
    throw new Error('Windows 批处理路径或参数含不支持的特殊字符。');
  }
  const line = '"' + words.map(word => `"${word}"`).join(' ') + '"';
  const interpreter = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
  if (interpreter.length + ' /d /v:off /s /c '.length + line.length > 8191) throw new Error('Windows 批处理命令过长。');
  return {command: interpreter, args: ['/d', '/v:off', '/s', '/c', line], file, windowsVerbatimArguments: true};
}

module.exports = {windowsLaunch, windowsEnv};
