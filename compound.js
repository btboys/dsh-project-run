'use strict';

const {setTimeout: delay} = require('node:timers/promises');

function memberState(member, run) {
  if (!member.runId || member.status === 'failed') return member;
  if (run?.runId !== member.runId) {
    return {...member, status: 'failed', error: '原服务已被替换或移除。', owned: false};
  }
  if (run.status !== 'running' || run.readiness === 'failed') {
    return {...member, status: 'failed', error: run.error || '服务已退出或正在停止。'};
  }
  return {...member, status: run.readiness || 'running'};
}

function summary(job, runs) {
  const members = [];
  let status = job.status;
  for (const [id, member] of job.states) {
    let current = member;
    if (runs && status === 'stopped' && !member.owned && member.runId) {
      const run = runs[id];
      current = run?.runId === member.runId && run.status === 'running'
        ? memberState(member, run) : {...member, status: 'stopped', error: null};
    } else if (runs && status !== 'stopped' && status !== 'stopping') {
      current = memberState(member, runs[id]);
    }
    if (current.status === 'failed' && status === 'running') status = 'failed';
    members.push([id, {status: current.status, error: current.error, owned: current.owned}]);
  }
  return {id: job.id, status, members: Object.fromEntries(members)};
}

function createCompounds(runner) {
  const jobs = new Map();
  const key = (root, id) => `${root}\0${id}`;
  let disposed = false;

  async function launch(job, id) {
    const state = job.states.get(id);
    state.status = 'starting';
    try {
      const {started, run} = await runner.startIfIdle(job.root, id);
      state.runId = run.runId;
      state.owned = started;
      if (started) job.order.push(id);
      Object.assign(state, memberState(state, run));
    } catch (error) {
      state.status = 'failed';
      state.error = error.message;
    }
  }

  async function schedule(job, members) {
    const states = job.states;
    while (!disposed && job.status === 'starting') {
      const batch = [];
      let skipped = false;
      for (const {id, dependsOn} of members) {
        const state = states.get(id);
        if (state.status !== 'waiting') continue;
        const failed = dependsOn.find(dep => ['failed', 'skipped'].includes(states.get(dep).status));
        if (failed) {
          skipped = true;
          state.status = 'skipped';
          state.error = `依赖 ${failed} 启动失败。`;
        } else if (dependsOn.every(dep => ['ready', 'running'].includes(states.get(dep).status))) {
          batch.push(launch(job, id));
        }
      }
      if (batch.length) await Promise.all(batch);
      else if (!skipped) await delay(100, undefined, {ref: false});
      if (disposed || job.status !== 'starting') return;
      const {runs} = await runner.list(job.root);
      if (disposed || job.status !== 'starting') return;
      for (const [id, state] of states) states.set(id, memberState(state, runs[id]));
      const values = [...states.values()];
      if (!values.some(state => ['waiting', 'starting'].includes(state.status))) {
        job.status = values.some(state => state.status === 'failed') ? 'failed' : 'running';
      }
    }
  }

  function begin(root, compound) {
    const {id, members} = compound;
    const states = new Map(members.map(m => [m.id, {status: 'waiting', owned: false, error: null}]));
    const job = {root, id, states, order: [], status: 'starting'};
    jobs.set(key(root, id), job);
    job.pending = schedule(job, members).catch(error => {
      if (job.status !== 'starting') return;
      job.status = 'failed';
      for (const state of states.values()) {
        if (!['waiting', 'starting'].includes(state.status)) continue;
        state.status = 'failed';
        state.error = error.message;
      }
    });
    return summary(job);
  }

  async function start(root, compound) {
    const job = jobs.get(key(root, compound.id));
    if (disposed) throw new Error('插件正在卸载。');
    if (job && job.status !== 'stopped') throw new Error('请先停止组合或使用重启。');
    return begin(root, compound);
  }

  async function shutdown(job, restartWith) {
    // Wait for in-flight spawns before taking the final ownership snapshot.
    await job.pending;
    let failed = false;
    for (const id of [...job.order].reverse()) {
      if (disposed) return;
      const state = job.states.get(id);
      if (!state.owned) continue;
      try {
        const run = await runner.stopOwned(job.root, id, state.runId);
        if (run?.runId === state.runId && ['running', 'stopping'].includes(run.status)) {
          throw new Error('服务未能停止。');
        }
        Object.assign(state, {owned: false, status: 'stopped', runId: null, error: null});
      } catch (error) {
        failed = true;
        state.status = 'failed';
        state.error = error.message;
      }
    }
    for (const state of job.states.values()) {
      if (state.owned) continue;
      // Reused instances keep their runId; summary reports whether they are still running.
      if (state.runId) Object.assign(state, {status: 'running', error: null});
      else Object.assign(state, {status: 'stopped', runId: null, error: null});
    }
    job.status = failed ? 'failed' : 'stopped';
    if (restartWith && !disposed && !failed) begin(job.root, restartWith);
  }

  async function stop(root, compound, restart = false) {
    const job = jobs.get(key(root, compound.id));
    if (!job || job.status === 'stopped') {
      if (restart) return start(root, compound);
      return job ? summary(job) : {id: compound.id, status: 'stopped', members: {}};
    }
    if (job.status === 'stopping') throw new Error('组合正在停止。');
    job.status = 'stopping';
    void shutdown(job, restart && compound);
    return summary(job);
  }

  function list(root, runs) {
    return Object.fromEntries([...jobs.values()].filter(job => job.root === root)
      .map(job => [job.id, summary(job, runs)]));
  }

  function forget(root, id) {
    const k = key(root, id);
    if (jobs.get(k)?.status === 'stopped') jobs.delete(k);
  }

  return {start, stop, restart: (root, compound) => stop(root, compound, true), list, forget,
    dispose() { disposed = true; jobs.clear(); }};
}

module.exports = {createCompounds};
