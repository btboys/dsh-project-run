'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {setTimeout: delay} = require('node:timers/promises');
const {windowsLaunch, windowsEnv} = require('../windows');
const {createRunner} = require('../runner');
const {tempDir, writeFiles} = require('./helpers');

const env = windowsEnv({PATH: 'C:\\ignored'}, {Path: '"C:\\Program Files\\node";D:\\tools', ComSpec: 'D:\\fake.exe'});
const files = ['C:\\Program Files\\node\\npm.cmd', 'D:\\tools\\npm.exe', 'D:\\tools\\node.exe',
  'D:\\repo\\mvnw.cmd', 'D:\\repo\\gradlew.bat'];
const launch = (file, args) => windowsLaunch(file, args, env, 'D:\\repo', f => files.includes(f));

test('Windows resolves PATH in order, runs native executables directly and adapts old wrappers', async () => {
  assert.equal(env.PATH, undefined);
  const npm = await launch('npm', ['run', 'build app']);
  assert.match(npm.command, /\\System32\\cmd\.exe$/i);
  assert.deepEqual(npm.args, ['/d', '/v:off', '/s', '/c', '""C:\\Program Files\\node\\npm.cmd" "run" "build app""']);
  assert.equal(npm.windowsVerbatimArguments, true);
  assert.equal((await launch('npm.cmd', [])).file, files[0]);
  for (const [name, file] of [['mvnw', files[3]], ['gradlew', files[4]]]) {
    assert.equal((await launch('D:\\repo\\' + name, [])).file, file);
    assert.equal((await launch(file, [])).file, file);
  }
  const direct = await launch('node', ['-e', 'console.log("100%")']);
  assert.equal(direct.command, files[2]);
  assert.deepEqual(direct.args, ['-e', 'console.log("100%")']);
  assert.ok(!direct.windowsVerbatimArguments);
});

test('batch commands reject unsafe or oversized arguments before spawn, never fall back to a shell', async () => {
  for (const value of ['a&b', 'a|b', 'x"', '%PATH%', '!foo!', 'a^b', '>', '<', '\n', 'x'.repeat(8192)]) {
    await assert.rejects(launch('npm', [value]), /批处理/);
  }
  await assert.rejects(launch('D:\\repo\\missing.cmd', []), /启动文件不可用/);
  await assert.rejects(launch('missing.cmd', []), /启动文件不可用/);
});

test('Windows wrappers run both stages and stop the child tree across restart', {skip: process.platform !== 'win32'}, async t => {
  const root = await tempDir('dsh spaced ');
  const runner = createRunner(await tempDir());
  t.after(() => runner.dispose());
  await writeFiles(root, {'mvnw.cmd': '@echo off\r\necho before:%~1\r\n',
    'gradlew.bat': `@echo off\r\n"${process.execPath}" service.js %*\r\n`,
    'service.js': 'console.log(process.pid, process.argv[2]); setInterval(()=>{}, 1000)'});
  await runner.save(root, {id: 'service', name: 'service', beforeRun: {command: './mvnw.cmd', args: ['first stage']},
    command: './gradlew.bat', args: ['second stage']});
  let previousPid;
  for (const action of ['start', 'restart']) {
    await runner[action](root, 'service');
    let child;
    for (let attempt = 0; !child && attempt < 200; attempt++) {
      const {text} = await runner.log(root, 'service');
      child = /before:first stage[\s\S]*?(\d+) second stage/.exec(text)?.[1];
      if (!child) await delay(25);
    }
    assert.ok(child, `${action}: expected both wrapper stages`);
    const pid = Number(child);
    assert.doesNotThrow(() => process.kill(pid, 0));
    if (previousPid) {
      assert.notEqual(pid, previousPid);
      assert.throws(() => process.kill(previousPid, 0), {code: 'ESRCH'});
    }
    previousPid = pid;
  }
  assert.equal((await runner.stop(root, 'service')).status, 'stopped');
  assert.throws(() => process.kill(previousPid, 0), {code: 'ESRCH'});
});
