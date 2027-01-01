'use strict';

const {randomUUID} = require('node:crypto');

function normalizeCompound(input, configs) {
  if (typeof input?.name !== 'string' || !input.name.trim() || input.name.length > 200 || input.name.includes('\0')) {
    throw new Error('请填写组合名称（最多 200 字符）。');
  }
  if (!Array.isArray(input.members) || !input.members.length || input.members.length > 128) {
    throw new Error('组合需要 1 至 128 个成员。');
  }
  const known = new Set(configs.map(c => c.id));
  const graph = new Map();
  const members = input.members.map(member => {
    const {id, dependsOn = []} = member ?? {};
    if (!known.has(id)) throw new Error('找不到组合成员对应的启动配置。');
    if (graph.has(id)) throw new Error(`组合成员重复：${id}`);
    if (!Array.isArray(dependsOn) || dependsOn.length > input.members.length || new Set(dependsOn).size !== dependsOn.length) {
      throw new Error(`成员 ${id} 的依赖无效或重复。`);
    }
    graph.set(id, dependsOn);
    return {id, dependsOn: [...dependsOn]};
  });
  const visiting = new Set(), done = new Set();
  function visit(id) {
    if (done.has(id)) return;
    if (!graph.has(id)) throw new Error('依赖项必须是本组合成员。');
    if (visiting.has(id)) throw new Error(`组合存在循环依赖：${[...visiting, id].join(' → ')}`);
    visiting.add(id);
    graph.get(id).forEach(visit);
    visiting.delete(id);
    done.add(id);
  }
  graph.forEach((_, id) => visit(id));
  return {id: input.id ?? `compound-${randomUUID()}`, name: input.name.trim(), members};
}

module.exports = {normalizeCompound};
