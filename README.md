# dsh-project-run

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

类似 IDEA Run Configuration 的 DeepSeek Harness（DSH）插件：为当前编码项目发现并保存启动配置，在会话标题栏直接运行、停止、重启并查看日志。

[开发计划与验收清单](docs/ROADMAP.md) · [贡献指南](CONTRIBUTING.md)

## 界面预览

<p align="center">
  <img src="docs/screenshot.png" alt="运行配置面板" width="600">
</p>
<p align="center"><sub>运行配置面板：配置详情与固定在底部的高亮运行输出</sub></p>

<p align="center">
  <img src="docs/toolbar.webp" alt="会话标题栏运行工具栏与最近配置" width="380">
</p>
<p align="center"><sub>会话标题栏运行工具栏与最近配置</sub></p>

## 功能

- **Spring Boot 自动配置**：静态读取生产源码的 Spring Boot `main` 入口以及 Maven/Gradle 构建文件的主类声明，按启动模块最近的构建描述自动识别 Maven 或 Gradle。Maven 使用 `spring-boot:run`，Gradle 使用 `bootRun`，优先使用项目 Wrapper。
- **IDEA Spring Boot 导入**：读取 `.run/*.run.xml`、`.idea/runConfigurations/*.xml`、`.idea/workspace.xml` 中的 `SpringBootApplicationConfigurationType` 配置，预览启动类、模块、JDK、Profile、JVM 参数、程序参数、工作目录、环境变量和启动前任务。无法解析的宏、模块、JDK、构建工具或不支持的启动前任务会列为问题，不会静默丢弃。
- **前端脚本自动配置**：读取各子包 `package.json` 的 `scripts`，从子包向项目根目录逐级查找。每层优先采用 `packageManager`（npm、pnpm、Yarn），同层锁文件或 `pnpm-workspace.yaml` 与声明冲突时只提示。无声明时按这些文件判断，线索冲突或管理器不受支持时需手动配置。当前层没有线索才向上继承，全程无线索则使用 npm。
- **类 IDEA 工具栏**：会话标题栏运行工具栏支持配置选择、最近配置、全部配置、快捷运行/停止和打开配置面板。每个配置项提供运行、编辑操作；调试入口暂不显示。
- **配置体验（0.3.0）**：面板支持先编辑后保存的配置复制、单级分组、Spring Profile/JDK/JVM/程序参数结构化编辑和脱敏命令预览。详见下方「配置编辑」。
- **工作树启动根（0.6.0）**：配置编辑时可手动填写启动根目录，或从当前项目的 Git 工作树候选中选择；留空沿用当前会话项目。工作目录、环境文件、启动前任务和相对路径命令都按该根目录解析。
- **显式执行**：在面板中手动运行、停止、重启，查看 stdout/stderr 和退出状态；运行输出自动高亮日志级别、时间、异常堆栈、字符串/数字/关键字及 ANSI 颜色。同一配置不能重复启动，停止时终止该次运行的进程树。不同配置可并行。
- **会话 AI 工具**：插件向会话注入 `project_run` 工具，AI 可在当前会话的项目内查看、扫描、保存、删除运行配置，并启动、停止、重启运行项和读取日志；与工具栏共用同一份配置和进程状态。

## 安装

要求 DSH `^0.3.0-alpha.1 || ^0.4.0-rc.1`、Node.js >= 22。

### DSH 兼容范围

- **0.4.0-rc.2**：实际运行验证（当前开发环境）。
- **0.3.0-alpha.1 – 0.3.x**：已按 API 源码核对；插件使用的 `webServer` 路由、`agents`、`workingDirectory`、`conversation.session.header.utilities` 插槽、`sessionId` / `useDocumentPortal` 标准属性及 `dsh.client` 模块加载接口均在该版本存在。尚未在 0.3 环境做实机回归。
- **低于 0.3.0-alpha.1**：不在支持范围内（`engines.dsh` 会拒绝）。

从源码安装：

```bash
git clone https://github.com/btboys/dsh-project-run.git
cd dsh-project-run
npm ci
```

然后在 DSH 的插件管理中选择添加本地插件目录 `dsh-project-run`，或通过 `plugin_manager` 安装该本地 bundle。插件依赖已在当前 profile 中生效后，打开目标项目所在会话，标题栏会出现运行工具栏。

> npm 包名为 `dsh-project-run`。首次 npm 发布完成后，可直接在 DSH 插件管理中安装；当前请从源码安装。

## 快速开始

1. 打开目标项目所在的 DSH 会话。
2. 点击标题栏配置选择器 →「编辑配置…」→「扫描项目」。
3. 面板会列出 IDEA 导入、Spring Boot 自动发现和前端脚本候选；无阻塞问题的确定入口自动保存。
4. 选择配置，在面板中点击「运行」，或关闭面板后在工具栏点击绿色三角形快捷运行。
5. 配置运行中时，工具栏绿色三角形会变为停止方块，点击即可停止；点击提示中的「查看日志」可打开对应配置和实时输出。

## 配置编辑（0.3.0）

- **复制**：配置详情点「复制」会打开「原名称（副本）」草稿，保存后才写入配置，取消不产生记录。副本使用独立 ID，保留分组名，不继承原配置的环境变量值、自定义参数、就绪检测和识别元数据，并提示需要补全的内容；同名副本不会覆盖原项。副本 ID 在打开草稿时生成，刷新失败后重试保存会更新同一副本。
- **分组**：配置可填写单级分组名，首尾空白会被去除，留空归入「未分组」；列表按组展示，重启后保留。
- **Spring 编辑**：Maven/Gradle 的 Spring 配置提供 Profile、JDK 目录、程序参数、JVM 参数字段，直接读写实际参数（`args`）和环境变量（`env`），保留高级文本编辑。Profile 来源包括环境变量 `SPRING_PROFILES_ACTIVE`、Maven `-Dspring-boot.run.profiles`、程序参数中的 `--spring.profiles.active` 和 JVM 参数中的 `-Dspring.profiles.active`；同一 Profile 出现在多个位置时字段只读并提示用原始参数编辑，避免生成相互矛盾的配置。Gradle `bootRun` 不支持直接传入 JVM 参数，编辑器会明确提示。IDEA 问题草稿（仍有未解决识别问题）会把导入的 Profile、可用 JDK、JVM 与程序参数回填到编辑草稿，保存时写入真实 args/env；保存后不再回填，请以实际 args/env 为准，清空的字段不会在重开时恢复。
- **命令预览**：普通参数（模块路径、脚本名、启动类、普通标志，如 `--max-tokens`、`--tokenizer`）完整显示；只遮蔽敏感参数的值，例如 `--token=•••`、`-Ddb.password=•••`、`-Dspring-boot.run.arguments=--server.port=8081 --token=•••`，也遮蔽 Authorization/API Key 头、URL 用户名密码和查询参数中的敏感值。无法识别的自由文本密钥不会自动遮蔽。
- **环境变量编辑**：每行一个 `KEY=VALUE`。值中的换行写作 `\n`、回车写作 `\r`；值中反斜杠后跟 `n`、`r`、反斜杠或换行/回车时写作 `\\`。按此规则打开再保存不会拆分多行值或改变字面转义。

## 工作树启动根（0.6.0）

- 配置编辑页新增 **「启动根目录（可选）」**：可手动输入相对当前项目的路径或绝对路径，也可从输入框候选里选择当前项目的已有 Git 工作树；非 Git 项目只提供当前项目目录。
- 留空使用当前会话的工作目录；指定后会保存规范化的绝对路径，并在配置详情中展示。复制配置会保留该设置，清空则恢复默认。
- 工作目录、环境文件、启动前任务、相对路径启动命令以及子进程的 `PWD` 都按该启动根解析；保存和启动时会校验目录存在且为目录。

## 日志诊断与启动准备（0.5.0）

- 每个项目的每项配置在内存保留最近 5 次运行（含当前），每次最多 131072 个 UTF-16 代码单元。可切换历史、搜索、按级别筛选并导出。清理历史保留当前一次；删除配置或退出宿主后不保留历史。
- 面板显示原始输出，导出和 AI 工具按启动时的环境文件变量、显式变量及常见敏感参数脱敏。编码、截断或无标记的其他敏感信息仍需自行检查。
- 环境文件 `envFile` 相对项目根目录，限 128 KiB，每行 `KEY=VALUE`，忽略空行和整行 `#` 注释，值按字面读取，不展开变量。显式 `env` 优先于文件，文件优先于继承环境。
- 启动前任务 `beforeRun` 例：`{"command":"npm","args":["run","build"]}`。与主程序共享工作目录和环境，不经 shell。前置失败或取消不会启动主程序；就绪检测只针对主程序。扫描不执行任务。工具更新时传 `null` 可分别关闭两项。

## 多服务管理（0.4.0）

1. 为需要等待的服务设置就绪检测。TCP 检查 `127.0.0.1` 端口；HTTP 对本机 `http://` 地址发 GET 请求，接受 2xx，不跟随重定向（`localhost` 使用 IPv4）；日志按本次输出匹配字面关键字。默认超时 30 秒，可设 1–3600000 毫秒。未配置时只等待进程启动。TCP/HTTP 的目标端口必须是本服务自身将要监听的端口：启动前会检查该端口空闲，若端口已被其他进程占用（包括指向已运行的外部依赖端口）会拒绝启动；等待外部依赖请使用依赖关系和日志检测。
2. 在「启动组合」中选择已保存的配置，为每个成员选择依赖。组合与分类分组独立，一个配置可以加入多个组合。组合支持 1–128 个成员，不允许循环依赖。
3. 启动组合后，无依赖的服务并行启动。上游失败只跳过依赖它的分支；超时不会自动杀进程，排查日志后可停止或重启组合。就绪检测只在启动时执行，不做持续健康监控。
4. 停止组合只停止该组合启动且未被替换的实例；被复用的独立服务保持运行，并在组合成员中继续显示其真实状态。其他组合复用这些服务时，原组合停止会使复用方失去该服务。编辑或删除组合前先停止，删除配置前先解除引用。TCP/HTTP 启动前检查端口占用，不按端口结束外部进程。

`project_run` 示例（将 `api`、`web` 换成 `list` 返回的配置 ID）：

```json
{"action":"save","config":{"id":"api","readiness":{"type":"http","url":"http://127.0.0.1:8080/health","timeoutMs":60000}}}
```
```json
{"action":"saveCompound","compound":{"name":"本地联调","members":[{"id":"api","dependsOn":[]},{"id":"web","dependsOn":["api"]}]}}
```

传 `readiness: null` 清除检测。`saveCompound` 携带组合 ID 时整体更新。用返回的组合 ID 调用 `startCompound`、`stopCompound`、`restartCompound` 或 `removeCompound`；启停在后台执行，用 `list` 查看进度。

## 使用语义

`project_run` 的 `list`、`scan`、`save` 返回配置摘要：环境变量只列键名，参数、问题和扫描警告只列数量，命令与导入元数据不返回。完整内容请在面板查看。更新只传 `id` 和要改的字段，例如 `{"action":"save","config":{"id":"已有配置ID","name":"本地服务"}}`。未传字段保持不变，显式传入 `env`、`args` 会整体替换对应字段，`env: {}` 清空配置中的环境变量。工具拒绝写入遮蔽占位符。

AI 日志按启动时显式配置的环境变量值、常见敏感参数和授权标记遮蔽，错误详情在本地面板查看。短值可能误遮正常文本。面板仍显示原始日志；工具输入、名称、路径、继承环境、编码或截断的值、无标记自由文本不保证脱敏。请勿在日志中打印凭据。

- 配置保存在 `DSH_HOME/dsh-project-run/projects/<项目路径哈希>.json`，按项目根目录隔离，不写入 IDEA 原文件。环境变量值随配置保存在本机私有文件中，预览默认遮蔽。
- 扫描只读取项目文件，不安装依赖、不运行脚本或构建工具，也不自动启动服务。
- 会话中的 AI 通过 `project_run` 工具操作运行项（`action`：`list`、`scan`、`save`、`remove`、`start`、`stop`、`restart`、`log`），按当前会话的项目根目录隔离，与标题栏面板共享配置和运行状态。
- 无阻塞问题的确定入口在扫描时自动保存；重复扫描不复制配置，不覆盖用户修改，也不覆盖 IDEA 导入的设置。有多个入口的模块只列出候选，由用户选择；有问题或无法映射的条目可先保存为草稿，编辑补全并明确确认清除问题后才能运行。
- Gradle 的 `bootRun` 不能通过命令行传入 JVM 参数或指定启动类；这类 IDEA 配置会列为问题，提示写入 `build.gradle`，程序参数通过 `--args` 传入。
- 运行使用 `spawn(..., {shell:false})`，工作目录限制在当前项目内。相对路径命令按工作目录解析；裸命令从 PATH 查找。停止先向进程组长发送 SIGTERM，必要时再清理整个进程组，不匹配或结束其他会话的进程。
- 重启先检查配置问题、空命令、工作目录、显式启动文件路径和目标端口占用。端口已被占用时，程序会检查监听者是否属于旧服务的进程树：属于旧服务（例如为运行中的服务补配自身端口就绪检测后重启）则允许重启；属于外部进程或无法确认归属时保留原进程并拒绝。预检失败保留原进程；停止超时不重复启动。裸命令在启动时由 PATH 查找，启动失败不自动回滚。监听者归属通过系统工具查询（macOS/Linux 使用 `lsof`、`ps` 与 `/proc` 回退，Windows 使用 `netstat` 与 PowerShell），启动后切换了进程组或守护化的服务可能无法归属到旧进程树。
- 插件卸载时会停止自身启动的进程树，不删除已保存配置。
- 重启前会同时检查主命令与启动前命令的显式文件路径。预检不执行启动前任务，任务实际运行失败时不会自动恢复旧服务。
- Windows 下使用 `mvnw.cmd`、`gradlew.bat`。仅批处理通过系统 `cmd.exe` 启动，拒绝含双引号、控制字符、`%!^&|<>`、末尾反斜杠或过长的命令行；原生程序直接启动。Windows 进程树停止、重启和端口归属已实机验证，不支持包含这些特殊字符的批处理参数。
- IDEA 重扫保留本地修改；同名同模块同主类的不同设置需手选，Profile 与环境变量冲突时须先解决。静态扫描不执行动态 Gradle 表达式，非标准源码目录可能需要手动配置。
- 不支持断点调试、远程主机运行、SSH 部署或自动启动。

## 开发与测试

```bash
npm ci
npm test
```

测试使用临时目录、假 Wrapper 和无害的 Node 进程，不依赖真实 Spring Boot、Maven、Gradle 或远程服务。

## 目录结构

| 文件 | 职责 |
| --- | --- |
| `index.mjs` | DSH Host 入口，注册当前会话的项目路由 |
| `tools.js` | 会话 AI 工具 `project_run` 的定义与参数校验 |
| `application.js` | 扫描流程编排、候选合并与操作分发 |
| `discovery.js` | 静态文件收集与 `package.json` 脚本发现 |
| `spring.js` | Spring Boot 入口发现、Maven/Gradle 识别与命令映射 |
| `idea.js` | IDEA Spring Boot 运行配置导入与宏解析 |
| `runner.js` | 本地配置存储、进程启动/停止、日志与清理 |
| `readiness.js` | 本机端口预检与启动就绪探测 |
| `ports.js` | 监听端口归属判断（判断占用者是否属于旧服务进程树） |
| `compound-config.js`、`compound.js` | 组合校验、依赖调度、运行实例归属 |
| `xml.js` | 受限 XML 解析辅助 |
| `client.js` | 会话标题栏工具栏、运行菜单与配置面板 |
| `test/` | Node.js 单元与集成测试 |

## 参与贡献

欢迎提交 Issue 和 Pull Request。开发约定、测试要求和提交规范见 [CONTRIBUTING.md](CONTRIBUTING.md)。安全问题请按 [SECURITY.md](SECURITY.md) 私密报告。

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
