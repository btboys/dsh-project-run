'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createRunner} = require('../runner');
const {tempDir} = require('./helpers');
const source = fs.readFileSync(require.resolve('../client.js'), 'utf8');
const helpers = source.slice(source.indexOf('function quoteArg'), source.indexOf('function fmtTime'));
const EVIDENCE = {'build descriptor': '构建文件的主类声明', source: '生产源码的可执行 main 入口', IDEA: 'IDEA Spring Boot 配置'};
const {copyDraft, commandLine, springFields, envToText, parseEnvText, previewRows, maskSecrets} =
  new Function('EVIDENCE', helpers + 'return {copyDraft, commandLine, springFields, envToText, parseEnvText, previewRows, maskSecrets}')(EVIDENCE);

test('dirty editors guard close and log navigation until discard is accepted', () => {
  const guards = source.slice(source.indexOf('const dirty = useRef'), source.indexOf('navigation.current = viewLog'));
  let accepted = false, closed = false, selected;
  const ui = new Function('window', 'onClose', 'setSelectedId', `
    const busy = false, useRef = current => ({current}), setEditing = () => {}, setTab = () => {}, setConfirmDelete = () => {};
    ${guards.slice(0, guards.lastIndexOf('useEffect('))}
    return {dirty, compoundDirty, close, viewLog};
  `)({confirm: () => accepted}, () => closed = true, id => selected = id);
  ui.dirty.current = true;
  ui.close(); ui.viewLog('b');
  assert.equal(closed, false);
  assert.equal(selected, undefined);
  assert.equal(ui.dirty.current, true);
  accepted = true; ui.viewLog('b');
  assert.equal(selected, 'b');
  assert.equal(ui.dirty.current, false);
  accepted = false; ui.compoundDirty.current = true; ui.close();
  assert.equal(closed, false);
});

async function panel({refresh: refreshImpl, worktrees = []} = {}) {
  const root = await tempDir(), storage = await tempDir();
  const runner = createRunner(storage);
  const handlers = source.slice(source.indexOf('const loadWorktrees ='), source.indexOf('const removeSelected ='));
  const noop = () => {};
  const editor = new Function('rpc', 'noop', 'refreshImpl', helpers + `
    let editing, selected, busy = '';
    const dirty = {current: false};
    const sessionId = 's', setNotice = noop, setConfirmDelete = noop, refresh = refreshImpl || noop, setTab = noop,
      setError = e => { if (e) throw Error(e); }, setBusy = b => busy = b,
      setEditing = e => editing = typeof e === 'function' ? e(editing) : e, setSelectedId = id => selected = id;
    ${handlers}
    return {openEdit, openNew, saveEditor, draft: () => editing, selected: () => selected};
  `)((_, op, args) => op === 'worktrees' ? Promise.resolve({worktrees}) : runner.save(root, args.config), noop, refreshImpl);
  return {...editor, save: async config => (await runner.save(root, config)).config,
    list: async () => (await createRunner(storage).list(root)).configs};
}

test('editor saves and clears preparation without enabling it in copies', async () => {
  const ui = await panel();
  ui.openEdit(await ui.save({name: 'demo', command: 'node'}));
  Object.assign(ui.draft(), {envFile: '.env', beforeCommand: 'npm', beforeArgs: 'run\nbuild app'});
  await ui.saveEditor();
  const [saved] = await ui.list();
  assert.deepEqual(saved.beforeRun, {command: 'npm', args: ['run', 'build app']});
  assert.equal(saved.envFile, '.env');
  ui.openEdit(saved, true);
  assert.ok(!ui.draft().beforeCommand && !ui.draft().envFile);
  ui.openEdit(saved);
  Object.assign(ui.draft(), {beforeCommand: '', beforeArgs: '', envFile: ''});
  await ui.saveEditor();
  const [cleared] = await ui.list();
  assert.ok(!cleared.envFile && !cleared.beforeRun);
});

test('editor saves, copies and clears a manual launch root', async () => {
  const ui = await panel();
  const tree = await tempDir('worktree-');
  ui.openEdit(await ui.save({name: 'demo', command: 'node'}));
  Object.assign(ui.draft(), {root: tree});
  await ui.saveEditor();
  const [saved] = await ui.list();
  assert.equal(saved.root, fs.realpathSync(tree));
  ui.openEdit(saved, true);
  assert.equal(ui.draft().root, fs.realpathSync(tree));
  await ui.saveEditor();
  assert.equal((await ui.list()).length, 2);
  ui.openEdit(saved);
  ui.draft().root = '';
  await ui.saveEditor();
  const cleared = (await ui.list()).find(item => item.id === saved.id);
  assert.equal(cleared.root, undefined);
});

test('editor loads worktree suggestions for the launch root picker', async () => {
  const tree = fs.realpathSync(await tempDir('worktree-'));
  const ui = await panel({worktrees: [tree]});
  ui.openEdit(await ui.save({name: 'demo', command: 'node'}));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(ui.draft().worktreeOptions, [tree]);
});

test('copy stays local until saved, drops secrets and scan identity, survives reload independently', async () => {
  const ui = await panel();
  const original = await ui.save({name: 'api', kind: 'spring', command: 'mvn', cwd: '.',
    args: ['-f', 'api/pom.xml', '-Dspring-boot.run.arguments=--token=secret', 'spring-boot:run'],
    env: {KEY: 'secret'}, metadata: {programArgs: 'secret'}, notes: ['secret']});
  ui.openEdit(original, true);
  assert.doesNotMatch(JSON.stringify(ui.draft()) + commandLine(original), /secret/);
  assert.deepEqual(await ui.list(), [original]);
  Object.assign(ui.draft(), {name: original.name, group: '  dev  ', clearIssues: true});
  await ui.saveEditor();
  const [first, copy] = await ui.list();
  assert.deepEqual(first, original);
  assert.equal(copy.group, 'dev');
  assert.notEqual(copy.id, first.id);
  assert.equal(ui.selected(), copy.id);
  assert.deepEqual(copy.args, ['-f', 'api/pom.xml', 'spring-boot:run']);
  assert.equal(copy.metadata, undefined);
  assert.deepEqual(copyDraft({name: 'x', command: 'node', args: ['--token', 'secret']}).args, []);
});

for (const gradle of [true, false]) test(`${gradle ? 'Gradle' : 'Maven'} editor round trip`, async () => {
  const ui = await panel();
  const args = gradle ? ['-p', 'my app', ':api:bootRun'] : ['-f', 'my app/pom.xml', 'spring-boot:run'];
  ui.openEdit(await ui.save({name: 'app', cwd: '.', command: gradle ? 'gradle' : 'mvn', args, env: {KEEP: 'a=b'}}));
  const values = ['dev,test', '/jdk 21', '--name="hello world"', '-Xmx512m'];
  if (gradle) assert.match(springFields(ui.draft()).warning, /JVM/);
  for (const [i, input] of springFields(ui.draft()).inputs.entries()) {
    const field = springFields(ui.draft()).inputs[i];
    ui.draft()[input.key] = field.change(values[i]);
  }
  await ui.saveEditor();
  const [saved] = await ui.list();
  assert.equal(saved.env.KEEP, 'a=b');
  assert.deepEqual(saved.args.filter(arg => args.includes(arg)), args);
  ui.openEdit(saved);
  assert.deepEqual(springFields(ui.draft()).inputs.map(f => f.value), values.slice(0, gradle ? 3 : 4));
  ui.draft().envText += '\nJAVA_HOME=other';
  assert.match(springFields(ui.draft()).warning, /重复/);
});

test('IDEA metadata preview restores and masks fields, and drafts backfill editable values', async () => {
  const metadata = {
    sourceFile: 'workspace.xml', configName: 'app', moduleName: 'api', moduleDir: 'api',
    mainClass: 'com.example.App', tool: 'maven', modulePath: null, settingsRoot: null,
    jdk: '/jdk 21', jdkDisplay: 'corretto-21', activeProfiles: 'dev',
    jvmOptions: '-Ddb.password=secret -Xmx512m', programArgs: '--server.port=8081 --token=secret',
    workingDirectory: null, beforeLaunch: ['Make'], evidence: 'IDEA',
  };
  const rows = previewRows(metadata);
  const row = key => rows.find(([label]) => label === key)?.[1];
  assert.equal(row('JDK'), 'corretto-21');
  assert.equal(row('Spring Profile'), 'dev');
  assert.equal(row('JVM 参数'), '-Ddb.password=••• -Xmx512m');
  assert.equal(row('程序参数'), '--server.port=8081 --token=•••');
  assert.doesNotMatch(JSON.stringify(rows), /secret/);
  assert.equal(previewRows({jdk: '/jdk 8', evidence: 'IDEA'}).find(([label]) => label === 'JDK')[1], '/jdk 8');

  const ui = await panel();
  const draft = await ui.save({name: 'idea-draft', kind: 'idea', command: '', args: [], env: {},
    issues: ['缺少启动命令'], metadata});
  ui.openEdit(draft);
  assert.equal(ui.draft().envText, 'JAVA_HOME=/jdk 21\nSPRING_PROFILES_ACTIVE=dev');
  assert.deepEqual(ui.draft().args, [
    '-Dspring-boot.run.arguments=--server.port=8081 --token=secret',
    '-Dspring-boot.run.jvmArguments=-Ddb.password=secret -Xmx512m',
  ]);
  let fields = springFields(ui.draft());
  assert.deepEqual(fields.inputs.map(field => field.value), [
    'dev', '/jdk 21', '--server.port=8081 --token=secret', '-Ddb.password=secret -Xmx512m',
  ]);
  assert.equal(fields.warning, '');
  const change = (label, value) => {
    const field = fields.inputs.find(item => item.label === label);
    ui.draft()[field.key] = field.change(value);
    fields = springFields(ui.draft());
  };
  change('Profile', 'test');
  change('程序参数', '--server.port=9090');
  change('JVM 参数', '-Xmx1g');
  Object.assign(ui.draft(), {command: 'mvn', clearIssues: true});
  await ui.saveEditor();
  const [saved] = await ui.list();
  assert.deepEqual(saved.args, [
    '-Dspring-boot.run.arguments=--server.port=9090',
    '-Dspring-boot.run.jvmArguments=-Xmx1g',
  ]);
  assert.deepEqual(saved.env, {JAVA_HOME: '/jdk 21', SPRING_PROFILES_ACTIVE: 'test'});
  assert.deepEqual(saved.metadata, {...metadata, fieldsApplied: true});

  const unknown = await ui.save({name: 'idea-unknown', kind: 'idea', command: 'mvn', args: [], env: {}, issues: ['缺少构建信息'],
    metadata: {...metadata, tool: null}});
  ui.openEdit(unknown);
  const unknownFields = springFields(ui.draft());
  assert.match(unknownFields.warning, /未识别构建工具/);
  assert.match(unknownFields.warning, /Maven/);
  assert.ok(ui.draft().argsText.includes('-Dspring-boot.run.jvmArguments='));

  const gradle = await ui.save({name: 'idea-gradle', kind: 'idea', command: 'gradle', args: ['--args=--keep=1'], env: {}, issues: ['缺少构建信息'],
    metadata: {...metadata, tool: 'gradle', programArgs: '--ignored', jvmOptions: '-Xmx1g'}});
  ui.openEdit(gradle);
  assert.equal(ui.draft().argsText, '--args=--keep=1');
  assert.equal(ui.draft().envText, 'JAVA_HOME=/jdk 21\nSPRING_PROFILES_ACTIVE=dev');
  const gradleFields = springFields(ui.draft());
  assert.deepEqual(gradleFields.inputs.map(field => field.label), ['Profile', 'JDK 目录', '程序参数']);
  assert.match(gradleFields.warning, /JVM/);
  assert.ok(!ui.draft().argsText.includes('-Dspring-boot.run.jvmArguments='));
});

test('profile field follows env, Maven profile, program and JVM arguments', async () => {
  const ui = await panel();
  const open = async (name, args, env = {}) => {
    ui.openEdit(await ui.save({name, kind: 'spring', command: 'mvn', cwd: '.', args, env}));
    return springFields(ui.draft()).inputs.find(field => field.label === 'Profile');
  };
  let profile = await open('program', ['-Dspring-boot.run.arguments=--spring.profiles.active=dev', 'spring-boot:run']);
  assert.equal(profile.value, 'dev');
  assert.ok(!profile.disabled);
  assert.equal(profile.change('test'), '-Dspring-boot.run.arguments=--spring.profiles.active=test\nspring-boot:run');
  assert.equal(ui.draft().envText, '');

  profile = await open('program-extra', ['-Dspring-boot.run.arguments=--server.port=8081 --spring.profiles.active=dev --token=x', 'spring-boot:run']);
  assert.equal(profile.change('test'), '-Dspring-boot.run.arguments=--server.port=8081 --spring.profiles.active=test --token=x\nspring-boot:run');
  assert.equal(profile.change(''), '-Dspring-boot.run.arguments=--server.port=8081 --token=x\nspring-boot:run');
  profile = await open('program-only', ['-Dspring-boot.run.arguments=--spring.profiles.active=dev', 'spring-boot:run']);
  assert.equal(profile.change(''), 'spring-boot:run');

  profile = await open('maven-profile', ['-Dspring-boot.run.profiles=dev', 'spring-boot:run']);
  assert.equal(profile.value, 'dev');
  assert.equal(profile.change('test'), '-Dspring-boot.run.profiles=test\nspring-boot:run');
  assert.equal(profile.change(''), 'spring-boot:run');

  profile = await open('jvm-profile', ['-Dspring-boot.run.jvmArguments=-Dspring.profiles.active=dev -Xmx512m', 'spring-boot:run']);
  assert.equal(profile.value, 'dev');
  assert.equal(profile.change('test'), '-Dspring-boot.run.jvmArguments=-Dspring.profiles.active=test -Xmx512m\nspring-boot:run');
  assert.equal(profile.change(''), '-Dspring-boot.run.jvmArguments=-Xmx512m\nspring-boot:run');

  profile = await open('direct-jvm', ['-Dspring.profiles.active=dev', 'spring-boot:run']);
  assert.equal(profile.change('test'), '-Dspring.profiles.active=test\nspring-boot:run');
  assert.equal(profile.change(''), 'spring-boot:run');

  profile = await open('gradle-program', ['--args=--spring.profiles.active=dev']);
  assert.equal(profile.value, 'dev');
  assert.equal(profile.change('test'), '--args=--spring.profiles.active=test');
  assert.equal(profile.change(''), '');
});

test('profile field is read-only with a warning when several sources set it', async () => {
  const ui = await panel();
  ui.openEdit(await ui.save({name: 'conflict', kind: 'spring', command: 'mvn', cwd: '.',
    args: ['-Dspring-boot.run.profiles=test', 'spring-boot:run'], env: {SPRING_PROFILES_ACTIVE: 'dev'}}));
  const result = springFields(ui.draft());
  const profile = result.inputs.find(field => field.label === 'Profile');
  assert.equal(profile.disabled, true);
  assert.match(result.warning, /Profile.*重复或冲突/);
  assert.ok(result.inputs.some(field => field.label === 'JDK 目录' && !field.disabled));

  ui.draft().envText += '\nSPRING_PROFILES_ACTIVE=other';
  assert.match(springFields(ui.draft()).warning, /Profile 重复或格式不标准/);

  ui.openEdit(await ui.save({name: 'embedded-conflict', kind: 'spring', command: 'mvn', cwd: '.',
    args: ['-Dspring-boot.run.arguments=--spring.profiles.active=dev --spring.profiles.active=test', 'spring-boot:run']}));
  const embedded = springFields(ui.draft());
  assert.equal(embedded.inputs.find(field => field.label === 'Profile').disabled, true);
  assert.match(embedded.warning, /Profile.*重复或冲突/);
});

test('failed refresh after saving a copy retries on the same client id', async () => {
  let refreshes = 0;
  const ui = await panel({refresh: async () => { refreshes++; if (refreshes === 1) throw new Error('refresh failed'); }});
  const original = await ui.save({name: 'api', kind: 'spring', command: 'mvn', cwd: '.',
    args: ['-f', 'api/pom.xml', 'spring-boot:run'], issues: []});
  ui.openEdit(original, true);
  const copyId = ui.draft().id;
  assert.match(copyId, /^[A-Za-z0-9._-]{1,128}$/);
  assert.notEqual(copyId, original.id);
  Object.assign(ui.draft(), {clearIssues: true});
  await assert.rejects(ui.saveEditor(), /refresh failed/);
  assert.equal((await ui.list()).length, 2);
  await ui.saveEditor();
  const configs = await ui.list();
  assert.equal(configs.length, 2);
  assert.equal(configs.filter(config => config.id === copyId).length, 1);
  assert.ok(configs.some(config => config.id === original.id));

  ui.openNew();
  const firstId = ui.draft().id;
  ui.openNew();
  assert.match(firstId, /^[A-Za-z0-9._-]{1,128}$/);
  assert.notEqual(firstId, ui.draft().id);
});

test('multiline env values round trip without splitting into new keys', async () => {
  const env = {CERT: 'line1\nB=line2', WIN: 'C:\\Users\\bin', ESCAPED: 'a\\n\\r\\\\b', CR: 'x\ry'};
  const ui = await panel();
  const saved = await ui.save({name: 'env', kind: 'command', command: 'node', cwd: '.', args: ['server.js'], env});
  ui.openEdit(saved);
  assert.equal(ui.draft().envText, envToText(env));
  assert.doesNotMatch(ui.draft().envText, /\nB=line2/);
  await ui.saveEditor();
  const [roundTrip] = await ui.list();
  assert.deepEqual(roundTrip.env, env);
  assert.equal(Object.hasOwn(roundTrip.env, 'B'), false);

  ui.openEdit(roundTrip);
  ui.draft().envText += '\nEXTRA=1';
  await ui.saveEditor();
  const [edited] = await ui.list();
  assert.deepEqual(edited.env, {...env, EXTRA: '1'});

  for (const value of ['', 'plain', 'a\nb', 'a\r\nb', 'C:\\Users\\bin', 'C:\\new\\run', '\\\\n literal', 'trail\\', 'a\\nb', 'x\nB=2']) {
    assert.equal(parseEnvText(envToText({VALUE: value})).VALUE, value);
  }
  assert.equal(parseEnvText('VALUE=a\\nb').VALUE, 'a\nb');
  assert.equal(parseEnvText('VALUE=a\\rb').VALUE, 'a\rb');
  assert.equal(parseEnvText('VALUE=C:\\Users\\bin').VALUE, 'C:\\Users\\bin');
});

test('main and preparation previews mask compound keys without hiding ordinary flags', () => {
  for (const key of ['--secret-key', '--secretKey', '-Dsecret.key', '--private_key', '--session-key']) {
    const preview = commandLine({command: 'node', args: [`${key}=fixture1`, key, 'fixture2', '--tokenizer=visible']});
    assert.doesNotMatch(preview, /fixture/);
    assert.match(preview, /tokenizer=visible/);
  }
  assert.doesNotMatch(maskSecrets('https://example.org/?private_key=fixture'), /fixture/);
});

test('command preview shows ordinary arguments and masks only sensitive values', () => {
  assert.equal(commandLine({command: 'mvn', args: ['-f', 'pom.xml', '-Dspring-boot.run.main-class=com.example.App', 'spring-boot:run']}),
    'mvn -f pom.xml -Dspring-boot.run.main-class=com.example.App spring-boot:run');
  assert.equal(commandLine({command: 'pnpm', args: ['run', 'dev:web', '--host=0.0.0.0', '--port=5173']}),
    'pnpm run dev:web --host=0.0.0.0 --port=5173');
  assert.equal(commandLine({command: '/Users/me/My Tools/node', args: ['server.js']}),
    '"/Users/me/My Tools/node" server.js');
  assert.equal(commandLine({command: 'node', args: ['--token', 'secret', 'server.js']}), 'node --token ••• server.js');

  const masked = commandLine({command: 'mvn', args: [
    '-Ddb.password=secret', '--spring.datasource.password=secret2', '--token=secret3',
    '-Dspring-boot.run.arguments=--server.port=8081 --token=secret4', '--args=--token=secret5', 'spring-boot:run',
  ]});
  assert.match(masked, /-Ddb\.password=•••/);
  assert.match(masked, /--spring\.datasource\.password=•••/);
  assert.match(masked, /--token=•••/);
  assert.match(masked, /-Dspring-boot\.run\.arguments=--server\.port=8081 --token=•••/);
  assert.match(masked, /--args=--token=•••/);
  assert.doesNotMatch(masked, /secret/);

  assert.equal(commandLine({command: 'curl', args: ['https://user:pass@example.com/api']}),
    'curl https://•••@example.com/api');
  assert.equal(maskSecrets('--token=secret'), '--token=•••');
  assert.equal(maskSecrets('-Ddb.password=secret'), '-Ddb.password=•••');
  assert.equal(maskSecrets('--spring.datasource.password=secret'), '--spring.datasource.password=•••');
  assert.equal(maskSecrets('--server.port=8081 --token=secret'), '--server.port=8081 --token=•••');
  assert.equal(maskSecrets('--token secret'), '--token •••');
  assert.equal(maskSecrets('password: value'), 'password: •••');
  assert.equal(maskSecrets('Authorization: Bearer xxx'), 'Authorization: •••');
  assert.equal(maskSecrets('https://user:pass@host/path'), 'https://•••@host/path');
});

test('command preview masks quoted secrets, auth headers and URL query tokens', () => {
  assert.equal(maskSecrets('"--token=secret"'), '"--token=•••"');
  assert.equal(maskSecrets('-Dspring-boot.run.arguments=--server.port=8081 --token=secret'),
    '-Dspring-boot.run.arguments=--server.port=8081 --token=•••');
  assert.equal(maskSecrets('--header=Authorization: Bearer xyz'), '--header=Authorization: •••');
  assert.equal(maskSecrets('--header="Authorization: Bearer xyz"'), '--header="Authorization:•••"');
  assert.equal(maskSecrets('https://example.com/x?token=abc&port=1'), 'https://example.com/x?token=•••&port=1');
  assert.equal(commandLine({command: 'curl', args: ['--header=Authorization: Bearer xyz', 'https://example.com/?api_key=k']}),
    'curl "--header=Authorization: •••" https://example.com/?api_key=•••');
  assert.equal(maskSecrets('-Dspring-boot.run.main-class=com.example.App'), '-Dspring-boot.run.main-class=com.example.App');
});

test('cleared imported fields stay cleared after saving and reopening', async () => {
  const ui = await panel();
  const metadata = {tool: 'maven', jdk: '/jdk 21', jdkDisplay: 'corretto-21', activeProfiles: 'dev',
    jvmOptions: '-Xmx512m -Ddb.password=secret', programArgs: '--token=secret', evidence: 'IDEA',
    sourceFile: 'a.xml', configName: 'x', moduleName: 'api', moduleDir: 'api', mainClass: 'com.example.App'};
  const draft = await ui.save({name: 'draft', kind: 'idea', command: '', args: [], env: {}, issues: ['缺少启动命令'], metadata});
  ui.openEdit(draft);
  assert.match(ui.draft().envText, /SPRING_PROFILES_ACTIVE=dev/);
  Object.assign(ui.draft(), {envText: '', argsText: '', command: 'mvn', clearIssues: true});
  await ui.saveEditor();
  const [saved] = await ui.list();
  assert.equal(saved.metadata.fieldsApplied, true);
  assert.deepEqual(saved.env, {});
  assert.deepEqual(saved.args, []);
  ui.openEdit(saved);
  assert.equal(ui.draft().envText, '');
  assert.equal(ui.draft().argsText, '');
  const labels = previewRows(saved.metadata).map(([label]) => label);
  assert.ok(!labels.includes('Spring Profile') && !labels.includes('JVM 参数') && !labels.includes('程序参数'));

  const plain = await ui.save({name: 'plain', kind: 'spring', command: 'java', args: ['-jar', 'app.jar'], env: {},
    issues: [], metadata: {...metadata}});
  ui.openEdit(plain);
  assert.equal(ui.draft().argsText, '-jar\napp.jar');
  assert.equal(ui.draft().envText, '');
});

test('profile edits keep quoting inside wrapper arguments', async () => {
  const ui = await panel();
  ui.openEdit(await ui.save({name: 'quoted', kind: 'spring', command: 'mvn', cwd: '.',
    args: ['-Dspring-boot.run.arguments=--spring.profiles.active="dev, test" --port=8080', 'spring-boot:run']}));
  const profile = springFields(ui.draft()).inputs.find(field => field.label === 'Profile');
  assert.equal(profile.value, 'dev, test');
  const changed = profile.change('prod, test');
  assert.equal(changed, '-Dspring-boot.run.arguments=--spring.profiles.active="prod, test" --port=8080\nspring-boot:run');
  ui.draft().argsText = changed;
  assert.equal(springFields(ui.draft()).inputs.find(field => field.label === 'Profile').value, 'prod, test');
});

test('masking tolerates apostrophes, quoted wrapper values, auth headers and ordinary flags', () => {
  assert.equal(maskSecrets("-Dspring-boot.run.jvmArguments=-Dgreeting=it's -Ddb.password=secret"),
    "-Dspring-boot.run.jvmArguments=-Dgreeting=it's -Ddb.password=•••");
  assert.equal(maskSecrets('-Dspring-boot.run.jvmArguments="-Xmx512m -Ddb.password=secret"'),
    '-Dspring-boot.run.jvmArguments="-Xmx512m -Ddb.password=•••"');
  assert.equal(maskSecrets('"--token secret"'), '"--token •••"');
  assert.equal(maskSecrets('Proxy-Authorization: Basic dXNlcjpwYXNz'), 'Proxy-Authorization: •••');
  assert.equal(maskSecrets('X-Api-Key: abc def'), 'X-Api-Key: •••');
  assert.equal(maskSecrets('--max-tokens=4096 --tokenizer=plain --cookie-jar=/tmp/c --token=secret'),
    '--max-tokens=4096 --tokenizer=plain --cookie-jar=/tmp/c --token=•••');
});

test('environment encoding round-trips short combinations of separators and backslashes', () => {
  const alphabet = ['\\', 'n', 'r', '\n', '\r', 'a', ';', ' '];
  const check = (prefix, depth) => {
    assert.equal(parseEnvText(envToText({V: prefix})).V, prefix);
    if (depth === 0) return;
    for (const ch of alphabet) check(prefix + ch, depth - 1);
  };
  check('', 3);
  for (const value of ['C:\\dir\\\nnext', 'C:\\dir\\\r\nnext', '\\\\\n', 'a\\\r', 'end\\']) check(value, 0);
});
