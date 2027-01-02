'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const path = require('node:path');
const {tempDir, writeFiles, JAVA_APP, POM} = require('./helpers');
const {createApplication} = require('../application');
const execFileAsync = promisify(execFile);

const NODE = process.execPath;
const mvnw = process.platform === 'win32' ? 'mvnw.cmd' : 'mvnw';

function ideaXml(vm, env = 'one') {
  return `<configuration name="Orders" type="SpringBootApplicationConfigurationType">
    <module name="app"/><option name="SPRING_BOOT_MAIN_CLASS" value="com.example.App"/>
    <option name="VM_PARAMETERS" value="${vm}"/><envs><env name="MODE" value="${env}"/></envs>
  </configuration>`;
}

test('worktree suggestions list the project and linked git worktrees', {skip: process.platform === 'win32'}, async t => {
  const root = await tempDir();
  const linked = path.join(await tempDir(), 'feature-tree');
  const app = createApplication(await tempDir());
  t.after(() => app.dispose());
  const git = (...args) => execFileAsync('git', ['-C', root, ...args], {windowsHide: true});
  await git('init');
  await writeFiles(root, {'README.md': 'probe'});
  await git('add', 'README.md');
  await git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init');
  await git('worktree', 'add', linked, '-b', 'feature-tree');
  const expected = [await fs.realpath(root), await fs.realpath(linked)].sort();
  const result = await app.dispatch(root, {op: 'worktrees'});
  assert.deepEqual([...result.worktrees].sort(), expected);
  const plain = await tempDir();
  assert.deepEqual((await app.dispatch(plain, {op: 'worktrees'})).worktrees, [await fs.realpath(plain)]);
});

test('IDEA moves and option edits preserve existing imports, including renamed legacy IDs', async t => {
  const root = await tempDir();
  const app = createApplication(await tempDir());
  t.after(() => app.dispose());
  await writeFiles(root, {'app/pom.xml': POM, '.idea/workspace.xml': ideaXml('-Xmx256m')});
  const [original] = (await app.scan(root)).configs;
  await writeFiles(root, {'.idea/workspace.xml': ideaXml('-Xmx512m')});
  const changed = await app.scan(root);
  assert.deepEqual(changed.added, []);
  assert.deepEqual(changed.configs, [original]);
  assert.equal(changed.candidates[0].saved, true);
  assert.match(changed.warnings.join(' '), /保留/);
  await app.dispatch(root, {op: 'remove', id: original.id});
  const custom = {...original, id: 'legacy', name: 'Custom', env: {MODE:'custom'}};
  await app.dispatch(root, {op:'save', config:custom});
  await writeFiles(root, {'.idea/workspace.xml': '<project/>', '.run/Orders.run.xml':ideaXml('-Xmx256m')});
  const moved = await app.scan(root);
  assert.deepEqual(moved.configs, [custom]);
  assert.equal(moved.candidates[0].saved, true);
});

test('conflicting IDEA copies require a choice and preserve both alternatives across rescans', async t => {
  const root = await tempDir();
  const app = createApplication(await tempDir());
  t.after(() => app.dispose());
  await writeFiles(root, {'app/pom.xml': POM, '.idea/runConfigurations/Orders.xml': ideaXml('', 'old'),
    '.run/Orders.run.xml': ideaXml('', 'new')});
  const result = await app.scan(root);
  assert.deepEqual(result.added, []);
  assert.equal(result.candidates.length, 2);
  assert.ok(result.candidates.every(c => c.requiresSelection && !c.saved));
  const selected = result.candidates.find(c => c.env.MODE === 'new');
  await app.dispatch(root, {op:'save', config:selected});
  const again = await app.scan(root);
  assert.deepEqual(again.configs.map(c => c.env.MODE), ['new']);
  assert.deepEqual(again.candidates.filter(c => c.saved).map(c => c.env.MODE), ['new']);
});

test('IDEA profiles remain independent across scans, reordering and late imports', async t => {
  const root = await tempDir();
  const app = createApplication(await tempDir());
  t.after(() => app.dispose());
  await writeFiles(root, {
    'app/pom.xml': POM, 'app/app.iml': '<module/>',
    'app/src/main/java/com/example/App.java': JAVA_APP('com.example', 'App'),
  });
  const scan = async names => {
    await writeFiles(root, {'.idea/workspace.xml': `<project><component name="RunManager">${names.map(name => `
      <configuration name="${name}" type="SpringBootApplicationConfigurationType">
        <module name="app"/><option name="SPRING_BOOT_MAIN_CLASS" value="com.example.App"/>
        <option name="ACTIVE_PROFILES" value="${name}"/>
        ${name === 'draft' ? '<method><option name="Unknown"/></method>' : ''}
      </configuration>`).join('')}</component></project>`});
    return app.scan(root);
  };
  const names = ['dev', 'test', 'local', 'draft'];
  const first = await scan(names);
  assert.deepEqual(first.configs.map(c => c.env.SPRING_PROFILES_ACTIVE).sort(), ['dev', 'local', 'test']);
  assert.equal(first.candidates.find(c => c.name === 'draft').saved, false);
  const original = first.configs[0];
  await app.dispatch(root, {op: 'remove', id: original.id});
  await app.dispatch(root, {op: 'save', config: {...original, id: 'idea-legacy', name: 'Custom'}});
  const again = await scan(names.reverse());
  assert.deepEqual(again.added, []);
  assert.equal(again.configs.find(c => c.id === 'idea-legacy').name, 'Custom');
  assert.equal(again.candidates.find(c => c.id === original.id).saved, true);
  for (const c of again.configs) await app.dispatch(root, {op: 'remove', id: c.id});
  const [auto] = (await scan([])).configs;
  assert.equal(auto.kind, 'spring');
  const late = await scan(['dev']);
  assert.equal(late.added.length, 1);
  assert.deepEqual(late.configs.find(c => c.id === auto.id), auto);
});

async function waitFor(fn, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error('waitFor timed out');
}

test('scan auto-saves discovery results, does not execute project code, and is idempotent', async (t) => {
  const root = await tempDir('app-project-');
  const storage = await tempDir('app-store-');
  const marker = path.join(root, 'executed.txt');
  await writeFiles(root, {
    'package.json': JSON.stringify({
      packageManager: 'pnpm@9.0.0',
      scripts: {dev: `node -e "require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')"`, custom: 'node -e "console.log(1)"'},
    }),
    'pnpm-lock.yaml': 'lockfileVersion: 9\n',
    'packages/web/package.json': JSON.stringify({scripts: {dev: 'vite'}}),
    [mvnw]: process.platform === 'win32' ? '@echo FAKE MVN %*\r\n@echo ran > executed-by-mvn\r\n' : '#!/bin/sh\necho "FAKE MVN $@"\nprintf ran > executed-by-mvn\nexit 0\n',
    'pom.xml': POM,
    'src/main/java/com/example/App.java': JAVA_APP('com.example', 'App'),
  });
  await fs.chmod(path.join(root, mvnw), 0o755);
  const app = createApplication(storage);
  t.after(() => app.dispose());
  const result = await app.dispatch(root, {op: 'scan'});
  assert.equal(result.candidates.filter(c => c.kind === 'frontend').length, 3);
  assert.equal(result.candidates.filter(c => c.kind === 'spring').length, 1);
  assert.ok(result.added.length >= 3);
  assert.equal(result.configs.length, result.added.length);
  assert.ok(result.candidates.every(c => c.saved === true));
  await assert.rejects(() => fs.access(marker), /ENOENT/);
  await assert.rejects(() => fs.access(path.join(root, 'executed-by-mvn')), /ENOENT/);

  const web = result.configs.find(c => c.metadata && c.metadata.script === 'dev' && c.cwd === 'packages/web');
  assert.equal(web.command, 'pnpm');
  assert.equal(web.args[1], 'dev');
  const spring = result.configs.find(c => c.kind === 'spring');
  assert.equal(spring.command, `./${mvnw}`);
  assert.ok(spring.args.includes('-Dspring-boot.run.main-class=com.example.App'));

  const modified = await app.dispatch(root, {op: 'save', config: {...spring, name: 'My Orders', env: {SERVER_PORT: '9090'}}});
  assert.equal(modified.saved, true);
  const second = await app.dispatch(root, {op: 'scan'});
  assert.equal(second.configs.length, result.configs.length);
  assert.equal(second.added.length, 0);
  const preserved = second.configs.find(c => c.id === spring.id);
  assert.equal(preserved.name, 'My Orders');
  assert.deepEqual(preserved.env, {SERVER_PORT: '9090'});

  const started = await app.dispatch(root, {op: 'start', id: spring.id});
  assert.equal(started.status, 'running');
  await waitFor(async () => (await app.dispatch(root, {op: 'list'})).runs[spring.id].status === 'exited');
  const log = await app.dispatch(root, {op: 'log', id: spring.id});
  assert.match(log.text, /FAKE|ran/);
  assert.equal(log.exitCode, 0);
  const next = await app.dispatch(root, {op: 'log', id: spring.id, runId: log.runId, cursor: log.cursor});
  assert.equal(next.text, '');
  assert.equal(next.reset, false);
});

test('IDEA configuration wins over matching Spring auto-discovery and configs stay isolated per project', async (t) => {
  const root = await tempDir('idea-project-');
  const other = await tempDir('other-project-');
  const storage = await tempDir('app-store-');
  await writeFiles(root, {
    'pom.xml': POM,
    'mvnw': '#!/bin/sh\nexit 0\n',
    'app/pom.xml': POM,
    'app/app.iml': '<module type="JAVA_MODULE" version="4"><component name="NewModuleRootManager"><content url="file://$PROJECT_DIR$/app" /></component></module>',
    'app/src/main/java/com/example/App.java': JAVA_APP('com.example', 'App'),
    '.idea/workspace.xml': `<project version="4"><component name="RunManager">
      <configuration name="Orders IDEA" type="SpringBootApplicationConfigurationType" factoryName="Spring Boot">
        <module name="app" /><option name="SPRING_BOOT_MAIN_CLASS" value="com.example.App" />
        <option name="ACTIVE_PROFILES" value="dev" /><option name="PROGRAM_PARAMETERS" value="--server.port=9090" />
        <option name="WORKING_DIRECTORY" value="$PROJECT_DIR$/app" />
        <envs><env name="ORDER_MODE" value="idea" /></envs>
        <method v="2"><option name="Make" enabled="true" /></method>
      </configuration>
    </component></project>`,
  });
  await fs.chmod(path.join(root, 'mvnw'), 0o755);
  await writeFiles(other, {'package.json': JSON.stringify({scripts: {start: 'node server.js'}}), 'package-lock.json': '{}'});
  const app = createApplication(storage);
  t.after(() => app.dispose());
  const result = await app.dispatch(root, {op: 'scan'});
  assert.equal(result.configs.length, 1);
  const saved = result.configs[0];
  assert.equal(saved.kind, 'idea');
  assert.equal(saved.name, 'Orders IDEA');
  assert.equal(saved.env.ORDER_MODE, 'idea');
  assert.equal(saved.env.SPRING_PROFILES_ACTIVE, 'dev');
  const ideaCandidate = result.candidates.find(c => c.kind === 'idea');
  const springCandidate = result.candidates.find(c => c.kind === 'spring');
  assert.equal(ideaCandidate.saved, true);
  assert.equal(springCandidate.saved, true);
  assert.equal(result.candidates.filter(c => c.kind === 'spring').length, 1);

  const otherResult = await app.dispatch(other, {op: 'scan'});
  assert.equal(otherResult.configs.length, 1);
  assert.equal(otherResult.configs[0].kind, 'frontend');
  assert.equal(otherResult.configs[0].name, 'start');
  const rootAgain = await app.dispatch(root, {op: 'list'});
  assert.equal(rootAgain.configs.length, 1);
  assert.equal(rootAgain.configs[0].id, saved.id);
});

test('candidate with unresolved IDEA prerequisites is listed but not auto-saved until explicitly saved as draft', async (t) => {
  const root = await tempDir('draft-project-');
  const storage = await tempDir('app-store-');
  await writeFiles(root, {
    'pom.xml': POM,
    '.run/Broken.run.xml': `<component name="ProjectRunConfigurationManager"><configuration name="Broken" type="SpringBootApplicationConfigurationType" factoryName="Spring Boot">
      <module name="missing" /><option name="SPRING_BOOT_MAIN_CLASS" value="com.example.App" />
      <method v="2"><option name="RunConfigurationTask" enabled="true" /></method>
    </configuration></component>`,
  });
  const app = createApplication(storage);
  t.after(() => app.dispose());
  const scanned = await app.dispatch(root, {op: 'scan'});
  assert.equal(scanned.configs.length, 0);
  assert.equal(scanned.candidates.length, 1);
  const candidate = scanned.candidates[0];
  assert.equal(candidate.saved, false);
  assert.equal(candidate.command, '');
  assert.ok(candidate.issues.length >= 2);
  const saved = await app.dispatch(root, {op: 'save', config: candidate});
  assert.equal(saved.saved, true);
  assert.ok(saved.config.issues.length >= 2);
  const listed = await app.dispatch(root, {op: 'list'});
  assert.equal(listed.configs.length, 1);
  await assert.rejects(() => app.dispatch(root, {op: 'start', id: candidate.id}), /识别问题/);
});

test('scan refreshes legacy default names while preserving custom names', async (t) => {
  const root = await tempDir('legacy-name-project-');
  const storage = await tempDir('legacy-name-store-');
  await writeFiles(root, {
    'package.json': JSON.stringify({scripts: {dev: 'vite', start: 'vite'}}),
    'pom.xml': POM,
    'mvnw': '#!/bin/sh\n',
    'src/main/java/com/example/App.java': JAVA_APP('com.example', 'App'),
  });
  const app = createApplication(storage);
  t.after(() => app.dispose());
  const base = {cwd: '.', env: {}, issues: []};
  await app.dispatch(root, {op: 'save', config: {...base, id: 'old-frontend', kind: 'frontend',
    name: '. · dev', command: 'npm', args: ['run', 'dev'],
    metadata: {packageDir: '.', script: 'dev', packageManager: 'npm'}}});
  await app.dispatch(root, {op: 'save', config: {...base, id: 'custom-frontend', kind: 'frontend',
    name: '我的启动', command: 'npm', args: ['run', 'start'],
    metadata: {packageDir: '.', script: 'start', packageManager: 'npm'}}});
  await app.dispatch(root, {op: 'save', config: {...base, id: 'manual-rename', kind: 'frontend',
    name: '临时名称', command: 'npm', args: ['run', 'start'],
    metadata: {packageDir: '.', script: 'start', packageManager: 'npm'}}});
  await app.dispatch(root, {op: 'save', config: {...base, id: 'manual-rename', kind: 'frontend',
    name: '. · start', command: 'npm', args: ['run', 'start'],
    metadata: {packageDir: '.', script: 'start', packageManager: 'npm'}}});
  await app.dispatch(root, {op: 'save', config: {...base, id: 'old-spring', kind: 'spring',
    name: `${path.basename(root)} · com.example.App`, command: './mvnw', args: ['spring-boot:run'],
    metadata: {tool: 'maven', moduleDir: '.', mainClass: 'com.example.App', evidence: 'source'}}});

  const scanned = await app.dispatch(root, {op: 'scan'});
  const byId = new Map(scanned.configs.map(config => [config.id, config.name]));
  assert.equal(byId.size, 4);
  assert.equal(byId.get('old-frontend'), 'dev');
  assert.equal(byId.get('custom-frontend'), '我的启动');
  assert.equal(byId.get('manual-rename'), '. · start');
  assert.equal(byId.get('old-spring'), `${path.basename(root)} · App`);
  assert.deepEqual(scanned.warnings, []);
});

test('a saved same-name copy stays independent through rescans and never overwrites the original', async t => {
  const root = await tempDir('copy-scan-');
  const app = createApplication(await tempDir('copy-store-'));
  t.after(() => app.dispose());
  await writeFiles(root, {'package.json': JSON.stringify({scripts: {dev: 'vite'}})});
  const first = await app.dispatch(root, {op: 'scan'});
  const original = first.configs[0];
  const source = require('node:fs').readFileSync(require.resolve('../client.js'), 'utf8');
  const {copyDraft} = new Function(source.slice(source.indexOf('function quoteArg'), source.indexOf('function evidenceLabel')) + 'return {copyDraft};')();
  const draft = copyDraft(original);
  assert.notEqual(draft.id, original.id);
  const saved = await app.dispatch(root, {op: 'save', config: {...draft, name: original.name, issues: []}});
  assert.equal(saved.config.id, draft.id);
  const again = await app.dispatch(root, {op: 'scan'});
  assert.equal(again.configs.length, 2);
  const byId = new Map(again.configs.map(config => [config.id, config]));
  assert.deepEqual(byId.get(original.id).args, original.args);
  assert.equal(byId.get(original.id).metadata.script, 'dev');
  assert.equal(byId.get(draft.id).metadata, undefined);
  assert.equal(byId.get(draft.id).cwd, '.');
});
