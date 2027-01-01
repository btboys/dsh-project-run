'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');

const excluded = new Set(['node_modules', 'target', 'build', 'dist', 'out', 'coverage', 'vendor', '__pycache__']);
const locks = new Map([
  ['package-lock.json', 'npm'], ['npm-shrinkwrap.json', 'npm'], ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun'],
]);
const markers = new Set(['package.json', 'pnpm-workspace.yaml', ...locks.keys(), 'pom.xml',
  'mvnw', 'mvnw.cmd', 'gradlew', 'gradlew.bat', 'build.gradle', 'settings.gradle', 'build.gradle.kts', 'settings.gradle.kts']);

// Keep the scan read-only and bounded even when the selected workspace is a home directory.
async function collectFiles(root, warnings = []) {
  const files = [], dirs = [''];
  let entries = 0, depthClipped = false;
  for (let i = 0; i < dirs.length; i++) {
    const dir = dirs[i];
    try {
      for await (const entry of await fs.opendir(path.join(root, dir))) {
        if (++entries > 150000) {
          warnings.push('项目扫描达到 150000 项上限，仅展示已发现的配置。');
          return files.sort();
        }
        const name = entry.name, file = dir ? `${dir}/${name}` : name;
        if (entry.isDirectory()) {
          if (excluded.has(name) || (name.startsWith('.') && name !== '.idea' && name !== '.run')) continue;
          if (dir.endsWith('.idea') && name !== 'runConfigurations' && name !== 'modules') continue;
          if (dir.endsWith('.idea/modules') && !name.endsWith('.iml')) continue;
          if (file.split('/').length <= 40) dirs.push(file);
          else depthClipped = true;
        } else if (entry.isFile() && (markers.has(name) || /\.(?:java|kt|iml)$/.test(name)
          || /(?:^|\/)\.run\/[^/]+\.run\.xml$|(?:^|\/)\.idea\/(?:workspace\.xml|modules\.xml|misc\.xml|runConfigurations\/[^/]+\.xml|modules\/[^/]+\.iml)$/.test(file))) {
          files.push(file);
        }
      }
    } catch (error) {
      warnings.push(`无法扫描 ${dir || '.'}：${error.code || error.message}`);
    }
  }
  if (depthClipped) warnings.push('已跳过深度超过 40 层的目录。');
  return files.sort();
}

function chooseManager(dir, manifests, evidence) {
  for (let at = dir;; at = path.posix.dirname(at)) {
    const pkg = manifests.get(at), found = evidence.get(at) || [];
    const managers = found.map(file => file === 'pnpm-workspace.yaml' ? 'pnpm' : locks.get(file));
    if (pkg && Object.hasOwn(pkg, 'packageManager')) {
      const declared = typeof pkg.packageManager === 'string' && /^(npm|pnpm|yarn)(?:@[^\s]+)?$/.exec(pkg.packageManager);
      if (!declared) return {command: '', issue: `${at}/package.json 的 packageManager 不受支持，请选择包管理器。`};
      const command = declared[1];
      const conflicts = found.filter((_, index) => managers[index] !== command);
      if (!conflicts.length) return {command};
      return {command, warning: `${at} 的 ${conflicts.join('、')} 与 packageManager 声明冲突，已采用 ${command}。`};
    }
    const choices = new Set(managers);
    if (choices.size > 1) return {command: '', issue: `${at} 的包管理器线索冲突（${[...choices].join('、')}），请手动选择。`};
    if (choices.size === 1) {
      const [command] = choices;
      return command === 'bun' ? {command: '', issue: '暂不支持 Bun，请手动配置启动命令。'} : {command};
    }
    if (at === '.') return {command: 'npm'};
  }
}

async function discoverFrontend(root, files, warnings = []) {
  const manifests = new Map(), evidence = new Map(), configs = [];
  for (const file of files) {
    const dir = path.posix.dirname(file), name = path.posix.basename(file);
    if (locks.has(name) || name === 'pnpm-workspace.yaml') {
      if (!evidence.has(dir)) evidence.set(dir, []);
      evidence.get(dir).push(name);
    }
    if (name !== 'package.json') continue;
    try {
      const target = path.join(root, file);
      if ((await fs.stat(target)).size > 1024 * 1024) throw new Error('文件超过 1 MiB');
      const pkg = JSON.parse((await fs.readFile(target, 'utf8')).replace(/^\uFEFF/, ''));
      if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) throw new Error('清单不是对象');
      manifests.set(dir, pkg);
    } catch (error) {
      warnings.push(`无法读取 ${file}：${error instanceof SyntaxError ? 'JSON 格式无效' : error.message}`);
    }
  }
  const priority = new Map(['dev', 'start', 'serve'].map((s, i) => [s, i]));
  for (const [dir, pkg] of manifests) {
    if (!pkg.scripts || typeof pkg.scripts !== 'object' || Array.isArray(pkg.scripts)) continue;
    const {command, issue, warning} = chooseManager(dir, manifests, evidence);
    if (warning && !warnings.includes(warning)) warnings.push(warning);
    for (const [name, body] of Object.entries(pkg.scripts)) {
      if (!name.trim() || typeof body !== 'string' || !body.trim()) continue;
      const issues = issue ? [issue] : [];
      if (/^-|[\u0000-\u001f\u007f]/.test(name)) issues.push('脚本名含控制字符或以短横线开头，请手动配置。');
      const key = createHash('sha256').update(JSON.stringify([dir, name])).digest('hex').slice(0, 32);
      const label = dir === '.' ? name : `${dir} · ${name}`;
      configs.push({id: `frontend-${key}`, kind: 'frontend', name: label, cwd: dir,
        command, args: ['run', name], env: {}, issues,
        metadata: {packageDir: dir, script: name, packageManager: command || null}});
    }
  }
  return configs.sort((a, b) => (priority.get(a.args[1]) ?? 3) - (priority.get(b.args[1]) ?? 3)
    || a.name.localeCompare(b.name));
}

module.exports = {collectFiles, discoverFrontend};
