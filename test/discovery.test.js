'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {tempDir, writeFiles} = require('./helpers');
const {collectFiles, discoverFrontend} = require('../discovery');

test('collectFiles skips dependencies and build output, and includes IDEA metadata', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'package.json': '{}',
    'node_modules/x/package.json': '{}',
    'target/classes/App.java': 'x',
    'src/main/java/App.java': 'x',
    '.idea/workspace.xml': '<project/>',
    '.idea/modules.xml': '<project/>',
    '.idea/modules/app.iml': '<module/>',
    '.idea/other.xml': '<x/>',
    '.run/Demo.run.xml': '<component/>',
    'README.md': 'not scanned',
  });
  const warnings = [];
  const files = await collectFiles(root, warnings);
  assert.ok(files.includes('package.json'));
  assert.ok(files.includes('src/main/java/App.java'));
  assert.ok(files.includes('.idea/workspace.xml'));
  assert.ok(files.includes('.idea/modules.xml'));
  assert.ok(files.includes('.idea/modules/app.iml'));
  assert.ok(files.includes('.run/Demo.run.xml'));
  assert.ok(!files.includes('node_modules/x/package.json'));
  assert.ok(!files.includes('target/classes/App.java'));
  assert.ok(!files.includes('.idea/other.xml'));
  assert.deepEqual(warnings, []);
});

test('collectFiles does not follow symlinks', async t => {
  const root = await tempDir();
  await writeFiles(root, {'package.json': '{}'});
  const outside = await tempDir();
  try {
    await fs.symlink(outside, path.join(root, 'linked-dir'));
    await fs.symlink(path.join(outside, 'secret.pom'), path.join(root, 'pom.xml'));
  } catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error.code)) {
      t.skip('Windows 未开启符号链接权限，跳过符号链接夹具');
      return;
    }
    throw error;
  }
  await writeFiles(outside, {'secret.pom': '<project/>'});
  const files = await collectFiles(root, []);
  assert.deepEqual(files, ['package.json']);
});

test('frontend discovers every script in every package and infers package managers', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'package.json': JSON.stringify({packageManager: 'pnpm@9.1.0', scripts: {dev: 'vite', custom: 'node task.cjs'}}),
    'pnpm-lock.yaml': 'lockfileVersion: 9\n',
    'apps/web/package.json': JSON.stringify({scripts: {dev: 'vite', build: 'vite build'}}),
    'apps/admin/package.json': JSON.stringify({scripts: {dev: 'vite --port 4000'}}),
    'tools/yarn/package.json': JSON.stringify({scripts: {start: 'node app.js'}}),
    'tools/yarn/yarn.lock': '',
    'tools/npm/package.json': JSON.stringify({scripts: {serve: 'http-server'}}),
    'tools/npm/package-lock.json': '{}',
  });
  const files = await collectFiles(root, []);
  const candidates = await discoverFrontend(root, files, []);
  const names = candidates.map(c => c.name);
  assert.ok(names.includes('dev'));
  assert.ok(names.includes('custom'));
  assert.ok(names.includes('apps/web · dev'));
  assert.ok(names.includes('apps/web · build'));
  assert.ok(names.includes('apps/admin · dev'));
  assert.ok(names.includes('tools/yarn · start'));
  assert.ok(names.includes('tools/npm · serve'));
  const webDev = candidates.find(c => c.name === 'apps/web · dev');
  assert.equal(webDev.cwd, 'apps/web');
  assert.equal(webDev.command, 'pnpm');
  assert.deepEqual(webDev.args, ['run', 'dev']);
  assert.equal(webDev.metadata.packageDir, 'apps/web');
  assert.equal(webDev.metadata.script, 'dev');
  assert.equal(candidates.find(c => c.name === 'tools/yarn · start').command, 'yarn');
  assert.equal(candidates.find(c => c.name === 'tools/npm · serve').command, 'npm');
  assert.ok(candidates.every(c => c.issues.length === 0));
  assert.deepEqual(candidates.slice(0, 2).map(c => c.args[1]), ['dev', 'dev']);
});

test('frontend inherits declarations, warns once for stale locks and respects child overrides', async () => {
  const root = await tempDir();
  const scripts = {dev: 'vite'};
  await writeFiles(root, {
    'package.json': JSON.stringify({packageManager: 'pnpm@9.0.0'}),
    'yarn.lock': '',
    'apps/a/package.json': JSON.stringify({scripts}),
    'apps/b/package.json': JSON.stringify({scripts}),
    'apps/c/package.json': JSON.stringify({scripts, packageManager: 'npm@10'}),
    'apps/d/package.json': JSON.stringify({scripts, packageManager: 'bun@1'}),
  });
  const warnings = [];
  const configs = await discoverFrontend(root, await collectFiles(root), warnings);
  assert.deepEqual(configs.map(c => c.command), ['pnpm', 'pnpm', 'npm', '']);
  for (const config of configs.slice(0, 3)) assert.deepEqual(config.issues, []);
  assert.match(configs[3].issues[0], /不受支持/);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /yarn\.lock.*pnpm/);
});

test('frontend reports unsupported managers, conflicts and invalid manifests', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'bun/package.json': JSON.stringify({scripts: {dev: 'vite'}}),
    'bun/bun.lock': '',
    'conflict/package.json': JSON.stringify({scripts: {start: 'node app.js'}}),
    'conflict/package-lock.json': '',
    'conflict/yarn.lock': '',
    'bad/package.json': '{ not json',
    'empty/package.json': JSON.stringify({scripts: {blank: '   ', real: 'node run.js'}}),
  });
  const warnings = [];
  const files = await collectFiles(root, warnings);
  const candidates = await discoverFrontend(root, files, warnings);
  const bun = candidates.find(c => c.cwd === 'bun');
  assert.equal(bun.command, '');
  assert.match(bun.issues.join('\n'), /暂不支持 Bun/);
  const conflict = candidates.find(c => c.cwd === 'conflict');
  assert.equal(conflict.command, '');
  assert.match(conflict.issues.join('\n'), /线索冲突/);
  assert.equal(candidates.some(c => c.cwd === 'empty' && c.args[1] === 'blank'), false);
  assert.equal(candidates.find(c => c.cwd === 'empty' && c.args[1] === 'real').command, 'npm');
  assert.ok(warnings.some(w => w.includes('bad/package.json') && w.includes('JSON 格式无效')));
});
