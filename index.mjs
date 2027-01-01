import {homedir} from 'node:os';
import {join} from 'node:path';
import application from './application.js';
import tools from './tools.js';

const {createApplication} = application;
const {createProjectRunTool} = tools;
const ROUTE = '/api/dsh-project-run';
const MAX_BODY = 2 * 1024 * 1024;

export const inject = ['webServer', 'agents', 'workingDirectory', 'tools'];

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let overflow = false;
    req.on('data', chunk => {
      if (overflow) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        overflow = true;
        chunks.length = 0;
        reject(new Error('请求内容过大。'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (overflow) return;
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('请求 JSON 无效。')); }
    });
    req.on('error', reject);
  });
}

function send(res, payload) {
  if (res.headersSent) {
    try { res.end(); } catch {}
    return;
  }
  res.writeHead(200, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'});
  res.end(JSON.stringify(payload));
}

export function apply(ctx) {
  const storageDir = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'dsh-project-run');
  const app = createApplication(storageDir);

  ctx.effect(() => ctx.tools.register(createProjectRunTool(ctx, app)), 'dsh-project-run: tools');

  ctx.effect(() => {
    const dispose = ctx.webServer.register({
      kind: 'prefix',
      path: ROUTE,
      async handler(req, res) {
        try {
          if (req.method !== 'POST') {
            send(res, {ok: false, error: '只支持 POST 请求。'});
            return;
          }
          const body = await readJson(req);
          if (!body || typeof body.sessionId !== 'string' || !body.sessionId) {
            throw new Error('缺少当前会话 ID。');
          }
          const agent = ctx.agents.get(body.sessionId);
          if (!agent || !agent.session) throw new Error('当前会话不可用，请切换会话后重试。');
          const root = ctx.workingDirectory.get(agent.session);
          if (!root) throw new Error('当前会话没有可用的项目目录。');
          const value = await app.dispatch(root, body);
          send(res, {ok: true, value});
        } catch (error) {
          send(res, {ok: false, error: error && error.message ? error.message : '运行配置请求失败。'});
        }
      }
    });
    return () => {
      dispose();
      return app.dispose();
    };
  }, 'dsh-project-run: routes');
}
