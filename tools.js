'use strict';

const ACTIONS = ['list', 'scan', 'save', 'remove', 'start', 'stop', 'restart', 'log'];
const NEEDS_ID = ['remove', 'start', 'stop', 'restart', 'log'];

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
          description: 'save 必填。运行配置：id（更新已有配置时传入，新建省略）、name、command（可执行文件或项目内相对路径，不经 shell）、args（字符串数组）、cwd（相对项目根目录，默认 "."）、env（环境变量键值对象）、kind、metadata 等；可直接回传 list/scan 返回的配置。issues 非空的配置不能启动。',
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
      if (args.action === 'save') {
        if (!args.config || typeof args.config !== 'object' || Array.isArray(args.config)) {
          throw new Error('save 需要 config 对象。');
        }
        request.config = args.config;
      } else if (NEEDS_ID.includes(args.action)) {
        if (typeof args.id !== 'string' || !args.id) throw new Error(`${args.action} 需要配置 id。`);
        request.id = args.id;
      }
      return app.dispatch(root, request);
    },
  };
}

module.exports = {createProjectRunTool, ACTIONS};
