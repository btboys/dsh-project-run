'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createRunner} = require('../runner');
const {tempDir} = require('./helpers');
const source = fs.readFileSync(require.resolve('../client.js'), 'utf8');
const helpers = source.slice(source.indexOf('function quoteArg'), source.indexOf('function evidenceLabel'));
const {copyDraft, commandLine, springFields} = new Function(helpers + 'return {copyDraft, commandLine, springFields}')();

async function panel() {
  const root = await tempDir(), storage = await tempDir();
  const runner = createRunner(storage);
  const handlers = source.slice(source.indexOf('const openEdit ='), source.indexOf('const removeSelected ='));
  const noop = () => {};
  const editor = new Function('rpc', 'noop', helpers + `
    let editing, selected, busy = '';
    const sessionId = 's', setNotice = noop, setConfirmDelete = noop, refresh = noop, setTab = noop,
      setError = e => { if (e) throw Error(e); }, setBusy = b => busy = b,
      setEditing = e => editing = e, setSelectedId = id => selected = id;
    ${handlers}
    return {openEdit, saveEditor, draft: () => editing, selected: () => selected};
  `)((_, op, {config}) => runner.save(root, config), noop);
  return {...editor, save: async config => (await runner.save(root, config)).config,
    list: async () => (await createRunner(storage).list(root)).configs};
}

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
