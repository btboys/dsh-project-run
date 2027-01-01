'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync(require.resolve('../client.js'), 'utf8');

// Render the stateless panel components without installing a second React runtime.
function createElement(type, props, ...children) {
  return typeof type === 'function' ? type(props) : {tag: type, ...props, children: children.flat(Infinity)};
}
const {ReadinessFields, serviceStatus, CompoundEditor, CompoundDetails} = new Function('React',
  source.slice(source.indexOf('const h = React.createElement'), source.indexOf('function ProjectRunPanel')) +
  'return {ReadinessFields, serviceStatus, CompoundEditor, CompoundDetails};')({createElement});
function nodes(tree, type) {
  if (!tree?.children) return [];
  return [...(tree.tag === type ? [tree] : []), ...tree.children.flatMap(child => nodes(child, type))];
}

test('probe changes drop stale fields and preserve numeric port and timeout', () => {
  let value = {type: 'log', keyword: 'private', timeoutMs: 5000};
  const render = () => ReadinessFields({value, onChange: next => value = next});
  const change = (field, input) => field.onChange({target: {value: input}});
  change(nodes(render(), 'select')[0], 'tcp');
  change(nodes(render(), 'input')[1], '9090');
  change(nodes(render(), 'input')[0], '1000');
  assert.deepEqual(value, {type: 'tcp', port: 9090, timeoutMs: 1000});
  change(nodes(render(), 'select')[0], '');
  assert.equal(value, null);
  assert.equal(serviceStatus({status: 'running', readiness: 'failed'}), 'unready');
  assert.equal(serviceStatus({status: 'stopped', readiness: 'ready'}), 'stopped');
});

const nameOf = id => id;
const compound = {id: 'dev', name: 'dev', members: [{id: 'db', dependsOn: []}, {id: 'api', dependsOn: []}]};
test('dependency editing keeps the saved graph immutable and prunes removed services', () => {
  let draft = compound;
  const render = () => CompoundEditor({draft, setDraft: next => draft = next, configs: compound.members, nameOf});
  const toggle = index => nodes(render(), 'input').filter(input => input.type === 'checkbox')[index].onChange();
  toggle(3);
  assert.deepEqual(draft.members[1].dependsOn, ['db']);
  assert.deepEqual(compound.members[1].dependsOn, []);
  toggle(0);
  assert.deepEqual(draft.members, [{id: 'api', dependsOn: []}]);
});

test('failed combination can be stopped or restarted but not edited before stop', () => {
  const run = {status: 'failed', members: {db: {status: 'failed', error: 'timeout'}, api: {status: 'skipped'}}};
  const actions = [];
  const tree = CompoundDetails({compound, run, nameOf, busy: false, act: (...args) => actions.push(args)});
  const button = text => nodes(tree, 'button').find(node => node.children.includes(text));
  assert.ok(nodes(tree, 'div').some(node => node.children.includes('timeout')));
  for (const text of ['启动', '编辑', '删除']) assert.ok(button(text).disabled);
  for (const text of ['停止', '重启']) {
    assert.ok(!button(text).disabled);
    button(text).onClick();
  }
  assert.deepEqual(actions, [['stopCompound', 'dev'], ['restartCompound', 'dev']]);
});
