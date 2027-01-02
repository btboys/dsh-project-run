'use strict';

const NEEDS_ID = ['remove', 'start', 'stop', 'restart', 'log',
  'removeCompound', 'startCompound', 'stopCompound', 'restartCompound'];
const ACTIONS = ['list', 'scan', 'save', 'saveCompound', ...NEEDS_ID];
// Only fixed domain messages may reach the model; OS and path errors stay local.
const PUBLIC_ERRORS = [
  /^找不到该启动配置。$/, /^配置正在运行，请先停止再删除。$/, /^该配置已在运行，不能重复启动。$/,
  /^启动命令为空，请先补全配置。$/, /^配置仍有未解决的识别问题，请先编辑确认。$/,
  /^启动命令不能指向项目外部。$/, /^原进程停止超时，未启动新进程。$/, /^启动文件不可用，未停止原进程。$/,
  /^请先从组合「.+」移除此配置。$/, /^端口 \d+ 已被(?:占用，未启动新进程|其他运行配置占用)。$/,
  /^找不到该启动组合。$/, /^请先停止组合再编辑或删除。$/, /^请先停止组合或使用重启。$/,
  /^组合正在停止。$/, /^服务未能停止。$/, /^插件正在卸载(?:，无法(?:操作配置|启动配置))?。$/,
  /^请填写组合名称（最多 200 字符）。$/, /^组合需要 1 至 128 个成员。$/, /^找不到组合成员对应的启动配置。$/,
  /^组合成员重复：.*$/, /^成员 .+ 的依赖无效或重复。$/, /^依赖项必须是本组合成员。$/, /^组合存在循环依赖：.*$/,
  /^就绪超时应为 1–3600000 毫秒的整数。$/, /^就绪端口应为 1–65535 的整数。$/,
  /^就绪地址必须是无凭证的本机 HTTP 地址（localhost、127\.0\.0\.1 或 \[::1\]）。$/,
  /^就绪日志关键字不能为空或超过 1024 个字符。$/, /^无效的就绪检测方式。$/,
];

// Arguments and arbitrary import metadata may contain credentials, even without a recognizable key.
function summary({id, name, kind, root, cwd, env, args, issues, saved, requiresSelection, readiness}) {
  return {id, name, ...(kind && {kind}), ...(root && {root}), cwd, envKeys: Object.keys(env || {}),
    ...(readiness && {readinessType: readiness.type}),
    argCount: args?.length || 0, issueCount: issues?.length || 0,
    ...(saved !== undefined && {saved}), ...(requiresSelection && {requiresSelection})};
}

const sensitive = String.raw`(?:authorization|password|passwd|secret|token|(?:api|access|secret|private|session)[-_.]?key|bearer)`;
const sensitiveArg = new RegExp(sensitive + '(?:=([\\s\\S]+)|$)', 'i');
const sensitiveLog = new RegExp(sensitive + String.raw`["']?[ \t]*[:= \t][^\r\n]*`, 'gi');
const nestedArg = new RegExp(sensitive + String.raw`(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s]+))`, 'gi');

function redactLog(text, env, args) {
  const secrets = new Set(Object.values(env || {}).filter(Boolean));
  for (const [index, arg] of args.entries()) {
    if (/^(?:-Dspring-boot\.run\.(?:arguments|jvmArguments)|--args)=/.test(arg)) {
      for (const [, double, single, plain] of arg.matchAll(nestedArg)) secrets.add(double || single || plain);
    }
    const match = sensitiveArg.exec(arg);
    if (!match) continue;
    const value = match[1] || args[index + 1];
    if (value) secrets.add(value);
  }
  // Mask in place so short values cannot multiply the size of a log or rewrite a marker.
  text = text.replace(sensitiveLog, '[REDACTED]');
  for (const value of [...secrets].sort((a, b) => b.length - a.length)) {
    text = text.replaceAll(value, '•'.repeat(value.length));
  }
  return text;
}

function runSummaries(runs) {
  return Object.fromEntries(Object.entries(runs).map(([id, state]) => [id, toolResult(state)]));
}

function toolResult(result) {
  if (result.members) return {id: result.id, status: result.status, members: runSummaries(result.members)};
  if (Object.hasOwn(result, 'error')) {
    const {error, ...state} = result;
    return {...state, hasError: Boolean(error)};
  }
  if (result.config) return {saved: result.saved, config: summary(result.config)};
  if (!result.configs) return result;
  const output = {configs: result.configs.map(summary), runs: runSummaries(result.runs),
    compounds: result.compounds || [], compoundRuns: runSummaries(result.compoundRuns || {})};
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
    description: '管理当前会话项目的运行配置和多服务组合，按项目根目录隔离。启动和重启会执行本地命令。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ACTIONS,
          description: 'list 查看配置、组合和运行状态；scan 扫描并自动保存无歧义项，不执行项目代码；save/remove 保存或删除配置；start/stop/restart 后台启动、停止进程树或重启；log 查看单项日志；对应的 Compound 操作管理组合，停止组合保留独立启动的服务。',
        },
        id: {
          type: 'string',
          description: '删除、启停、重启、日志必填；Compound 操作传组合 ID，否则传配置 ID。',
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
            root: {type: ['string', 'null'], description: '启动根目录（可选），可填工作树目录的相对或绝对路径；留空使用当前会话项目。工作目录、环境文件和相对命令都相对于它解析。'},
            cwd: { type: 'string' },
            env: { type: 'object', additionalProperties: true },
            envFile: {type: ['string', 'null'], description: '项目根目录下的相对路径，启动时读取 KEY=VALUE；显式 env 优先，null 关闭。'},
            beforeRun: {type: ['object', 'null'], additionalProperties: false, required: ['command'],
              description: '启动前执行的命令，失败阻止启动，null 关闭。',
              properties: {command: {type: 'string'}, args: {type: 'array', items: {type: 'string'}}}},
            kind: { type: 'string' },
            issues: { type: 'array', items: { type: 'string' } },
            readiness: {
              type: ['object', 'null'], additionalProperties: false,
              description: '本机就绪检测：tcp 配 port，http 配 http:// 地址 url（GET 返回 2xx），log 配 keyword。传 null 关闭。',
              required: ['type'],
              properties: {
                type: {type: 'string', enum: ['tcp', 'http', 'log']},
                port: {type: 'integer', minimum: 1, maximum: 65535},
                url: {type: 'string'}, keyword: {type: 'string'},
                timeoutMs: {type: 'integer', minimum: 1, maximum: 3600000, default: 30000},
              },
            },
          },
        },
        compound: {
          type: 'object', additionalProperties: false, required: ['name', 'members'],
          description: 'saveCompound 传完整组合，新建省略 id。成员 id 引用已有配置；dependsOn 指向本组合内上游配置，等待其就绪，无依赖则并行启动。组合失败后可重启，或先停止再修改、删除或启动。',
          properties: {
            id: {type: 'string'}, name: {type: 'string'},
            members: {type: 'array', minItems: 1, items: {
              type: 'object', additionalProperties: false, required: ['id', 'dependsOn'],
              properties: {id: {type: 'string'}, dependsOn: {type: 'array', items: {type: 'string'}}},
            }},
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
        if (/\[REDACTED\]|•+|(?:"|=)\*{3,}"/i.test(JSON.stringify(args.config))) {
          throw new Error('不能保存脱敏占位符，请省略未修改的字段。');
        }
        const {envKeys, argCount, issueCount, saved, requiresSelection, readinessType, ...config} = args.config;
        if (envKeys !== undefined && (!config.id || saved === false)) throw new Error('不能用摘要新建配置，请在面板保存候选。');
        request.config = config;
        request.patchExisting = !!config.id;
      } else if (args.action === 'saveCompound') {
        if (!args.compound || typeof args.compound !== 'object' || Array.isArray(args.compound)) {
          throw new Error('saveCompound 需要 compound 对象。');
        }
        request.compound = args.compound;
      } else if (NEEDS_ID.includes(args.action)) {
        if (typeof args.id !== 'string' || !args.id) throw new Error(`${args.action} 需要配置 id。`);
        request.id = args.id;
      }
      try {
        return toolResult(await app.dispatch(root, request, redactLog));
      } catch (error) {
        const message = error.message || '';
        if (PUBLIC_ERRORS.some(pattern => pattern.test(message))) {
          throw new Error(message);
        }
        throw new Error('运行配置操作失败，请在本地面板检查配置和工作目录。');
      }
    },
  };
}

module.exports = {createProjectRunTool, ACTIONS, redactLog};
