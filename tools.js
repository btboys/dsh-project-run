'use strict';

const ACTIONS = ['list', 'scan', 'save', 'remove', 'start', 'stop', 'restart', 'log'];
const NEEDS_ID = ['remove', 'start', 'stop', 'restart', 'log'];

// Arguments and arbitrary import metadata may contain credentials, even without a recognizable key.
function summary({id, name, kind, cwd, env, args, issues, saved, requiresSelection}) {
  return {id, name, ...(kind && {kind}), cwd, envKeys: Object.keys(env || {}),
    argCount: args?.length || 0, issueCount: issues?.length || 0,
    ...(saved !== undefined && {saved}), ...(requiresSelection && {requiresSelection})};
}

function redactLog(text, env, args) {
  const secrets = new Set(Object.values(env || {}).filter(Boolean));
  for (const [index, arg] of args.entries()) {
    const match = /(?:password|passwd|secret|token|api[-_]?key|access[-_]?key)(?:=(.+)|$)/i.exec(arg);
    if (!match) continue;
    const value = match[1] || args[index + 1];
    if (value) secrets.add(value);
  }
  // Mask in place so short values cannot multiply the size of a log or rewrite a marker.
  text = text.replace(/(?:authorization|password|passwd|secret|token|api[-_]?key|access[-_]?key|bearer)["']?[ \t]*[:= \t][^\r\n]*/gi, '[REDACTED]');
  for (const value of [...secrets].sort((a, b) => b.length - a.length)) {
    text = text.replaceAll(value, '•'.repeat(value.length));
  }
  return text;
}

function toolResult(result) {
  if (Object.hasOwn(result, 'error')) {
    const {error, ...state} = result;
    return {...state, hasError: Boolean(error)};
  }
  if (result.config) return {saved: result.saved, config: summary(result.config)};
  if (!result.configs) return result;
  const runs = Object.fromEntries(Object.entries(result.runs).map(([id, state]) => [id, toolResult(state)]));
  const output = {configs: result.configs.map(summary), runs};
  if (result.candidates) {
    output.candidates = result.candidates.map(summary);
    output.added = result.added;
    output.warningCount = result.warnings.length;
  }
  return output;
}

function createProjectRunTool(ctx, app) {
  return {
    name: 'project_run',
    host: 'independent',
    description: '配置并操作当前会话项目的运行项：查看、扫描、保存、删除运行配置，以及启动、停止、重启配置和查看日志。配置与进程按当前会话的项目根目录隔离。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ACTIONS,
          description: 'list 查看配置与运行状态；scan 扫描项目入口并自动保存无歧义项（只读，不执行项目代码）；save 保存或更新 config；remove 删除配置（运行中需先停止）；start 后台启动配置；stop 终止该配置的进程树；restart 重启配置；log 读取最近 stdout/stderr 输出与退出状态。',
        },
        id: {
          type: 'string',
          description: '已保存配置的 ID；remove、start、stop、restart、log 必填。',
        },
        config: {
          type: 'object',
          additionalProperties: true,
          description: '新建传 name、command，可选 args、cwd、env、kind、metadata。更新只传已有 id 和要修改的字段，省略字段保留，显式传 env 或 args 将整体替换。返回的是摘要，不可用于新建；issueCount 非零不可启动。',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            command: { type: 'string' },
            args: { type: 'array', items: { type: 'string' } },
            cwd: { type: 'string' },
            env: { type: 'object', additionalProperties: true },
            kind: { type: 'string' },
            issues: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}],
    },
    async execute(args, exec) {
      if (!args || typeof args !== 'object' || typeof args.action !== 'string') {
        throw new Error('缺少有效的 action。');
      }
      const agent = exec && exec.agent;
      if (!agent || !agent.session) throw new Error('project_run 需要在会话中调用。');
      const root = ctx.workingDirectory.get(agent.session);
      if (!root) throw new Error('当前会话没有可用的项目目录。');
      const request = {op: args.action};
      if (!ACTIONS.includes(args.action)) throw new Error('不支持的运行配置操作。');
      if (args.action === 'save') {
        if (!args.config || typeof args.config !== 'object' || Array.isArray(args.config)) {
          throw new Error('save 需要 config 对象。');
        }
        if (Array.isArray(args.config)) throw new Error('配置格式无效。');
        if (/\[REDACTED\]|•+|(?:"|=)\*{3,}"/i.test(JSON.stringify(args.config))) {
          throw new Error('不能保存脱敏占位符，请省略未修改的字段。');
        }
        const {envKeys, argCount, issueCount, saved, requiresSelection, ...config} = args.config;
        if (envKeys !== undefined && (!config.id || saved === false)) throw new Error('不能用摘要新建配置，请在面板保存候选。');
        request.config = config;
        request.patchExisting = !!config.id;
      } else if (NEEDS_ID.includes(args.action)) {
        if (typeof args.id !== 'string' || !args.id) throw new Error(`${args.action} 需要配置 id。`);
        request.id = args.id;
      }
      try {
        return toolResult(await app.dispatch(root, request, redactLog));
      } catch (error) {
        const message = error.message || '';
        if (/^(找不到该启动配置|配置正在运行，请先停止再删除|该配置已在运行，不能重复启动|启动命令为空，请先补全配置|配置仍有未解决的识别问题，请先编辑确认)。$/.test(message)) {
          throw new Error(message);
        }
        throw new Error('运行配置操作失败，请在本地面板检查配置和工作目录。');
      }
    },
  };
}

module.exports = {createProjectRunTool, ACTIONS};
