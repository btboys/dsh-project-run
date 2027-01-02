# 贡献指南

欢迎提交 Issue 和 Pull Request。提交前请先确认问题或需求，避免在未讨论的情况下做大规模重构。

## 开发环境

- Node.js >= 22
- npm（仓库包含 `package-lock.json`）
- DSH `^0.3.0-alpha.1 || ^0.4.0-rc.1`（当前实际验证版本为 `0.4.0-rc.2`）

```bash
npm ci
npm test
```

本地调试时，在 DSH 的插件管理中选择添加本地插件目录 `dsh-project-run`，或使用 `plugin_manager` 安装该本地 bundle。修改 `client.js` 后请在真实 DSH 页面验证工具栏和面板；修改 Host 模块后重新启用插件以载入新代码。

## 代码结构

| 文件 | 职责 |
| --- | --- |
| `index.mjs` | DSH Host 入口，注册当前会话的项目路由 |
| `application.js` | 扫描流程编排、候选合并与操作分发 |
| `discovery.js` | 静态文件收集与 `package.json` 脚本发现 |
| `spring.js` | Spring Boot 入口发现、Maven/Gradle 识别与命令映射 |
| `idea.js` | IDEA Spring Boot 运行配置导入与宏解析 |
| `runner.js` | 本地配置存储、进程启动/停止、日志与清理 |
| `xml.js` | 受限 XML 解析辅助 |
| `client.js` | 会话标题栏工具栏、运行菜单与配置面板 |

## 实现约束

- 扫描阶段只读取项目文件，不安装依赖、不执行构建脚本或项目代码。
- 不静默丢弃 IDEA 配置字段；无法解析的宏、模块、JDK 或启动前任务必须进入 `issues`，不能自动运行。
- 运行命令使用 `spawn(..., { shell: false })`，工作目录必须限制在当前项目内；Windows 下仅批处理文件经系统 `cmd.exe` 启动并拒绝有歧义的特殊字符；停止只清理本次启动的进程树。
- 配置与日志不要读取或打印真实凭据。测试使用临时目录、假 Wrapper 和无害的 Node 进程，不依赖真实 Spring Boot、Maven、Gradle 或远程服务。
- 新增发现、映射或进程控制逻辑时，请补充对应单元测试或集成测试。

## 提交 Pull Request

1. Fork 仓库并从主分支创建功能分支。
2. 使用 Conventional Commits 风格提交，例如 `feat(discovery): support custom gradle settings`、`fix(runner): kill remaining process group members`。
3. 确保 `npm test` 全部通过，并在 PR 描述中写明变更内容、验证方式和已知限制。
4. 不要提交 `node_modules/`、日志、构建产物或本地运行配置。

## 安全问题

请通过 [SECURITY.md](SECURITY.md) 描述的私密渠道报告安全问题，不要公开提交包含利用细节的 Issue。
