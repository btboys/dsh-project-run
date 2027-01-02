'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync(require.resolve('../client.js'), 'utf8');
const helpers = source.slice(source.indexOf('const ANSI_SEQ_RE'), source.indexOf('function ansi256Color'))
  + source.slice(source.indexOf('const logLevels'), source.indexOf('function mergeLog'))
  + source.slice(source.indexOf('function filterLogLines'), source.indexOf('function ProjectRunPanel'));
const filter = new Function(helpers + '\nreturn filterLogLines;')();

test('log scrolling survives short filters, resets on new runs and confirms cleanup', () => {
  const el = {scrollHeight: 500, clientHeight: 100, scrollTop: 0};
  const refs = [{current: el}, {current: true}], deps = [], buttons = {};
  let scroll, dialog, cleared = 0;
  const h = (type, props, label) => {
    if (props?.onScroll) scroll = () => props.onScroll({currentTarget: el});
    if (props?.role === 'alertdialog') dialog = props;
    if (type === 'button') buttons[label] = props;
  };
  const render = new Function('h', 'refs', 'deps', 'clear', helpers + `
    const highlightLog = () => [], Status = null, serviceStatus = () => '', fmtTime = () => '', useMemo = f => f();
    let s,r,e;
    const useRef = () => refs[r++], useState = () => {const i=s++; return [state[i], v => state[i]=v];};
    const useEffect = (fn, next) => {const i=e++; if (i && next.some((v,j) => v !== deps[i]?.[j])) fn(); deps[i]=next;};
    const state = ['', '', '', null, '', false];
    return (runId, text, past = '') => {
      s=r=e=0;
      state[2] = past; state[3] = {runId:past, text};
      return LogDock({id:'a', clear, log:{runId, text, history:[{runId}, {runId:'old'}]}});
    };`)(h, refs, deps, () => cleared++);
  render('a', 'one');
  assert.equal(el.scrollTop, 500);
  el.scrollTop = 20; scroll();
  el.scrollHeight = 100; el.scrollTop = 0; scroll();
  el.scrollHeight = 500; render('a', 'two');
  assert.equal(el.scrollTop, 0);
  render('b', 'two');
  assert.equal(el.scrollTop, 500);
  render('b', 'past', 'old');
  assert.equal(el.scrollTop, 0);
  buttons['清理历史'].onClick(); render('b', 'two');
  assert.equal(dialog['aria-label'], '清理历史日志');
  assert.equal(buttons['取消'].autoFocus, true);
  assert.equal(cleared, 0);
  buttons['确认清理'].onClick(); assert.equal(cleared, 1);
});

test('literal search ignores ANSI and case, keeps original colors and combines with the first level', () => {
  const warning = '[\x1b[33mWARNING\x1b[0m] Server [2]';
  const text = `${warning}\nINFO no error [2]\nerror other\n`;
  assert.equal(filter(text, '', ''), text);
  assert.equal(filter(text, 'warning] server [2]', 'WARN'), warning);
  assert.equal(filter(text, '[2]', 'ERROR'), '');
  assert.equal(filter(text, '', 'ERROR'), 'error other');
  assert.equal(filter('trace detail\nDEBUG info\nDEBUGGER', '', 'DEBUG'), 'trace detail\nDEBUG info');
});

test('export requests the displayed run and downloads only the filtered server-redacted response', async () => {
  const calls = [];
  let download, blob;
  const render = new Function('rpc', 'document', 'URL', 'setTimeout', helpers + `
    const values = ['api', 'INFO', 'past', {runId:'past', text:'INFO api secret'}, '', false];
    const useState = () => [values.shift(), () => {}], useRef = () => ({}), useEffect = () => {}, useMemo = f => f();
    const highlightLog = () => [], Status = null, serviceStatus = () => '', fmtTime = () => '';
    const h = (type, props, ...children) => { if (children[0] === '导出') return props.onClick; return children.flat().find(item => typeof item === 'function'); };
    return LogDock({sessionId:'s', id:'a', log:{runId:'now', text:'INFO api current', history:[{runId:'now'}, {runId:'past'}]}});`);
  const click = render(async (...args) => {
    calls.push(args);
    return {text: 'INFO api ***\nWARN api ***\nINFO other'};
  }, {createElement: () => ({click() { download = this.download; }})},
  {createObjectURL(value) { blob = value; }, revokeObjectURL() {}}, fn => fn());
  await click();
  assert.deepEqual(calls, [['s', 'exportLog', {id: 'a', historyId: 'past'}]]);
  assert.equal(download, 'run-past.log');
  assert.equal(await blob.text(), 'INFO api ***');
});
