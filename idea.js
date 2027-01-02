'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {parseXml, child, children, text} = require('./xml');
const {buildSpringCommand, settingsIncludes, idFor, posix} = require('./spring');

const MAX_FILE = 1024 * 1024;
const MAX_WORKSPACE = 8 * 1024 * 1024;

function parentDir(dir) {
  if (!dir || dir === '.') return null;
  const parent = path.posix.dirname(dir);
  return parent === '' ? '.' : parent;
}

function optionValue(config, name) {
  return children(config, 'option').find(node => node.attrs.name === name)?.attrs.value;
}

function walk(node, name, out = []) {
  if (!node) return out;
  if (node.name === name) out.push(node);
  for (const item of node.children) walk(item, name, out);
  return out;
}

async function readXml(root, file, limit = MAX_FILE) {
  const target = path.join(root, file);
  const stat = await fs.stat(target);
  if (stat.size > limit) throw new Error('文件超过大小上限');
  return parseXml(await fs.readFile(target, 'utf8'));
}

function resolveMacros(value, root, moduleDir) {
  const unknown = [];
  const out = String(value ?? '').replace(/\$[A-Za-z_][A-Za-z0-9_.-]*\$/g, macro => {
    if (macro === '$PROJECT_DIR$') return root;
    if (macro === '$MODULE_WORKING_DIR$' || macro === '$MODULE_DIR$') return path.join(root, moduleDir || '.');
    if (macro === '$USER_HOME$') return process.env.HOME || process.env.USERPROFILE || '';
    unknown.push(macro);
    return macro;
  });
  return {value: out, unknown: [...new Set(unknown)]};
}

function applyMacros(raw, field, root, moduleDir) {
  const result = resolveMacros(raw, root, moduleDir);
  return {
    value: result.value,
    issue: result.unknown.length ? `${field} 含无法解析的宏 ${result.unknown.join('、')}。` : null
  };
}

function parseDotIdeaPreferences(files) {
  const pomDirs = new Set(), gradleBuildDirs = new Set(), settingsDirs = new Set();
  for (const file of files) {
    const dir = path.posix.dirname(file), name = path.posix.basename(file);
    if (name === 'pom.xml') pomDirs.add(dir);
    else if (name === 'build.gradle' || name === 'build.gradle.kts') gradleBuildDirs.add(dir);
    else if (name === 'settings.gradle' || name === 'settings.gradle.kts') settingsDirs.add(dir);
  }
  return {pomDirs, gradleBuildDirs, settingsDirs};
}

async function buildModuleResolver(root, files, warnings) {
  const maps = parseDotIdeaPreferences(files);
  const fileSet = new Set(files);
  const moduleDirs = new Map();
  const gradlePaths = new Map();
  const add = (name, dir) => {
    if (!name) return;
    if (!moduleDirs.has(name)) moduleDirs.set(name, new Set());
    moduleDirs.get(name).add(dir);
  };

  // .iml files often carry the most direct module-name to content-root mapping.
  for (const file of files) {
    if (!file.endsWith('.iml')) continue;
    const name = path.posix.basename(file, '.iml');
    let dir = path.posix.dirname(file);
    try {
      const tree = await readXml(root, file);
      const content = walk(tree, 'content')[0];
      if (content && content.attrs.url) {
        let url = content.attrs.url.replace(/^file:\/\//, '');
        try { url = decodeURIComponent(url); } catch {}
        const resolved = resolveMacros(url, root, dir).value;
        const lexical = path.resolve(root, resolved);
        const rel = path.relative(root, lexical);
        if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) dir = rel === '' ? '.' : posix(rel);
      }
    } catch { /* The build descriptor and modules.xml mappings remain available. */ }
    add(name, dir);
  }

  for (const dir of maps.pomDirs) {
    let artifact = path.posix.basename(dir === '.' ? path.basename(root) : dir);
    try {
      const tree = await readXml(root, dir === '.' ? 'pom.xml' : `${dir}/pom.xml`);
      const project = child(tree, 'project');
      const artifactNode = child(project, 'artifactId');
      if (artifactNode && text(artifactNode)) artifact = text(artifactNode);
    } catch { /* A malformed pom is reported by Spring discovery. */ }
    add(artifact, dir);
    if (dir !== '.') add(path.posix.basename(dir), dir);
  }
  for (const dir of maps.gradleBuildDirs) add(path.posix.basename(dir === '.' ? path.basename(root) : dir), dir);
  for (const dir of maps.settingsDirs) add(path.posix.basename(dir === '.' ? path.basename(root) : dir), dir);

  for (const settingsDir of maps.settingsDirs) {
    for (const name of ['settings.gradle', 'settings.gradle.kts']) {
      const file = settingsDir === '.' ? name : `${settingsDir}/${name}`;
      if (!fileSet.has(file)) continue;
      try {
        const target = path.join(root, file);
        if ((await fs.stat(target)).size > MAX_FILE) throw new Error('文件超过大小上限');
        const source = await fs.readFile(target, 'utf8');
        for (const item of settingsIncludes(source)) {
          const dir = posix(path.posix.normalize(path.posix.join(settingsDir, item.dir)));
          if (dir.startsWith('../')) continue;
          gradlePaths.set(dir, item.gradlePath);
          add(path.posix.basename(dir), dir);
        }
      } catch (error) { warnings.push(`无法读取 ${file}：${error.message}`); }
    }
  }

  function resolveModule(name) {
    if (!name) return {issue: 'IDEA 配置未指定模块。'};
    const dirs = [...(moduleDirs.get(name) || [])];
    if (dirs.length === 1) return {dir: dirs[0]};
    if (dirs.length > 1) return {issue: `IDEA 模块 “${name}” 对应多个目录（${dirs.join('、')}），无法自动确认。`};
    return {issue: `无法从项目文件解析 IDEA 模块 “${name}” 对应的目录。`};
  }
  return {resolveModule, maps, gradlePaths};
}

function moduleBuildInfo(files, moduleDir, gradlePaths) {
  const fileSet = new Set(files);
  const pom = moduleDir === '.' ? 'pom.xml' : `${moduleDir}/pom.xml`;
  const gradleFiles = ['build.gradle', 'build.gradle.kts']
    .map(name => moduleDir === '.' ? name : `${moduleDir}/${name}`)
    .filter(name => fileSet.has(name));
  const hasPom = fileSet.has(pom);
  const isGradle = gradleFiles.length > 0 || gradlePaths.has(moduleDir) || ['settings.gradle', 'settings.gradle.kts']
    .some(name => fileSet.has(path.posix.join(moduleDir, name)));
  if (hasPom && isGradle) {
    return {issue: `目录 ${moduleDir} 同时存在 Maven 与 Gradle 构建描述，无法自动识别构建工具。`};
  }
  if (isGradle) {
    let settingsRoot = null;
    for (let at = moduleDir; at !== null; at = parentDir(at)) {
      if (fileSet.has(at === '.' ? 'settings.gradle' : `${at}/settings.gradle`) ||
          fileSet.has(at === '.' ? 'settings.gradle.kts' : `${at}/settings.gradle.kts`)) {
        settingsRoot = at; break;
      }
    }
    const root = settingsRoot || moduleDir;
    let modulePath = ':';
    if (moduleDir !== root) {
      modulePath = gradlePaths.get(moduleDir) || `:${path.posix.relative(root, moduleDir).split('/').join(':')}`;
    }
    return {tool: 'gradle', moduleDir, settingsRoot: root, modulePath};
  }
  if (hasPom) return {tool: 'maven', moduleDir};
  return {issue: `模块目录 ${moduleDir || '.'} 未找到 Maven 或 Gradle 构建文件。`};
}

function gradleMainClassIssue(springCandidates, moduleDir, mainClass) {
  const forModule = springCandidates.filter(candidate => candidate && candidate.kind === 'spring' &&
    candidate.metadata && candidate.metadata.moduleDir === moduleDir);
  if (forModule.some(candidate => candidate.metadata.evidence === 'build descriptor' &&
      candidate.metadata.mainClass === mainClass)) return null;
  const sourceMains = new Set(forModule.filter(candidate => candidate.metadata.evidence === 'source')
    .map(candidate => candidate.metadata.mainClass));
  if (sourceMains.size === 1 && sourceMains.has(mainClass)) return null;
  return `Gradle bootRun 不能从命令行指定启动类 ${mainClass}；请在 build.gradle 中声明 mainClass，或确保模块生产源码只有一个该启动类。`;
}

function ideaIdentity(meta) {
  if (typeof meta?.sourceFile !== 'string' || !meta.sourceFile || !meta.configName) return null;
  const project = meta.sourceFile.replace(/(?:^|\/)\.(?:run|idea)\/.*$/, '');
  return JSON.stringify([project, meta.configName, meta.moduleName, meta.mainClass]);
}

async function discoverIdea(root, files, springCandidates = [], warnings = []) {
  const resolver = await buildModuleResolver(root, files, warnings);
  const candidates = [];
  const variants = new Map();
  const configFiles = files
    .filter(file => /(^|\/)\.run\/[^/]+\.run\.xml$/.test(file) ||
      /(^|\/)\.idea\/runConfigurations\/[^/]+\.xml$/.test(file) ||
      /(^|\/)\.idea\/workspace\.xml$/.test(file))
    .sort((a, b) => Number(a.endsWith('/workspace.xml') || a === '.idea/workspace.xml') -
      Number(b.endsWith('/workspace.xml') || b === '.idea/workspace.xml'));

  for (const file of configFiles) {
    let tree;
    try {
      tree = await readXml(root, file, file.endsWith('/workspace.xml') ? MAX_WORKSPACE : MAX_FILE);
    } catch (error) {
      warnings.push(`无法解析 IDEA 配置文件 ${file}：${error.message}`);
      continue;
    }
    const configs = walk(tree, 'configuration').filter(node =>
      node.attrs.type === 'SpringBootApplicationConfigurationType' ||
      /SpringBootApplicationConfigurationType$/.test(node.attrs.type || '') ||
      node.attrs.factoryName === 'Spring Boot');
    for (const config of configs) {
      if (config.attrs.default === 'true') continue;
      const configName = config.attrs.name || '未命名 IDEA 配置';
      const issues = [], notes = [];
      const moduleName = child(config, 'module')?.attrs.name || '';
      const mainClassRaw = optionValue(config, 'SPRING_BOOT_MAIN_CLASS') ||
        optionValue(config, 'MAIN_CLASS_NAME') || '';
      const mainClass = mainClassRaw.trim();
      if (!mainClass) issues.push('IDEA 配置未指定 Spring Boot 启动类。');
      if (!moduleName) issues.push('IDEA 配置未指定模块。');

      const moduleResolution = moduleName ? resolver.resolveModule(moduleName) : {issue: null};
      if (moduleResolution.issue) issues.push(moduleResolution.issue);
      const moduleDir = moduleResolution.dir || null;
      const workingDirRaw = optionValue(config, 'WORKING_DIRECTORY') || '';
      let cwd = moduleDir || '.';
      const workingDirectory = workingDirRaw.trim() ? workingDirRaw : '$MODULE_WORKING_DIR$';
      const workingResolved = applyMacros(workingDirectory, '工作目录', root, moduleDir);
      if (workingResolved.issue) issues.push(workingResolved.issue);
      else {
        const abs = path.isAbsolute(workingResolved.value) ? workingResolved.value
          : path.resolve(root, workingResolved.value);
        const rel = path.relative(root, abs);
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          issues.push(`工作目录 ${workingDirectory} 不在当前项目内。`);
        } else {
          cwd = rel === '' ? '.' : posix(rel);
          try {
            const stat = await fs.stat(abs);
            if (!stat.isDirectory()) issues.push(`工作目录不是目录：${workingResolved.value}。`);
          } catch {
            issues.push(`工作目录不存在：${workingResolved.value}。`);
          }
        }
      }

      const env = {};
      const envNodes = children(config, 'envs').flatMap(group => children(group, 'env'));
      for (const envNode of envNodes) {
        const key = envNode.attrs.name, value = envNode.attrs.value ?? '';
        if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
          issues.push(`环境变量名无效：${key || '(空)'}。`);
          continue;
        }
        const resolved = applyMacros(value, `环境变量 ${key}`, root, moduleDir);
        if (resolved.issue) issues.push(resolved.issue);
        env[key] = resolved.value;
      }

      const profilesRaw = optionValue(config, 'ACTIVE_PROFILES') || '';
      const profiles = applyMacros(profilesRaw, 'Spring Profile', root, moduleDir);
      if (profiles.issue) issues.push(profiles.issue);
      if (profiles.value && Object.hasOwn(env, 'SPRING_PROFILES_ACTIVE') && env.SPRING_PROFILES_ACTIVE !== profiles.value) {
        issues.push('IDEA Profile 与 SPRING_PROFILES_ACTIVE 冲突，请核对并明确选择运行环境。');
      }
      const jvmRaw = optionValue(config, 'VM_PARAMETERS') || '';
      const jvm = applyMacros(jvmRaw, 'JVM 参数', root, moduleDir);
      if (jvm.issue) issues.push(jvm.issue);
      const programRaw = optionValue(config, 'PROGRAM_PARAMETERS') || '';
      const program = applyMacros(programRaw, '程序参数', root, moduleDir);
      if (program.issue) issues.push(program.issue);

      let jdk = null, jdkDisplay = '项目默认 JDK';
      const altEnabled = optionValue(config, 'ALTERNATIVE_JRE_PATH_ENABLED') === 'true';
      const altRaw = optionValue(config, 'ALTERNATIVE_JRE_PATH') || '';
      if (altEnabled) {
        jdkDisplay = altRaw || '(未填写)';
        if (!altRaw) issues.push('已启用替代 JDK，但未填写 JDK 路径或名称。');
        else {
          const alt = applyMacros(altRaw, 'JDK', root, moduleDir);
          if (alt.issue) issues.push(alt.issue);
          else if (!path.isAbsolute(alt.value)) {
            issues.push(`JDK “${altRaw}” 是 IDEA 内部名称，无法从项目文件解析为 JAVA_HOME；请改用 JDK 安装目录或保留默认 JDK。`);
          } else {
            try {
              const stat = await fs.stat(alt.value);
              if (!stat.isDirectory()) issues.push(`JDK 路径不是目录：${alt.value}`);
              else {
                const java = process.platform === 'win32' ? path.join(alt.value, 'bin', 'java.exe') : path.join(alt.value, 'bin', 'java');
                try { await fs.access(java); jdk = alt.value; jdkDisplay = alt.value; }
                catch { issues.push(`JDK 路径缺少 bin/java：${alt.value}`); }
              }
            } catch { issues.push(`JDK 路径不存在：${alt.value}`); }
          }
        }
      }

      const beforeLaunch = [];
      for (const method of children(config, 'method')) {
        const tasks = children(method, 'option');
        for (const task of tasks) {
          if (task.attrs.enabled === 'false') continue;
          const taskName = task.attrs.name || '(未命名任务)';
          beforeLaunch.push(taskName);
          if (taskName !== 'Make') {
            issues.push(`不支持的启动前任务：${taskName}，请在 IDEA 中停用后重新导入，或手工配置。`);
          }
        }
      }

      const metadata = {
        sourceFile: file, configName, moduleName, moduleDir, mainClass: mainClass || null,
        tool: null, modulePath: null, settingsRoot: null, jdk, jdkDisplay,
        activeProfiles: profiles.value, jvmOptions: jvm.value, programArgs: program.value,
        workingDirectory: workingResolved.value || workingDirectory,
        beforeLaunch, evidence: 'IDEA'
      };

      if (moduleResolution.dir) {
        const build = moduleBuildInfo(files, moduleDir, resolver.gradlePaths);
        if (build.issue) issues.push(build.issue);
        else {
          metadata.tool = build.tool;
          metadata.modulePath = build.modulePath || null;
          metadata.settingsRoot = build.settingsRoot || null;
          if (build.tool === 'gradle' && mainClass) {
            const gradleIssue = gradleMainClassIssue(springCandidates || [], moduleDir, mainClass);
            if (gradleIssue) issues.push(gradleIssue);
          }
        }
      }

      const commandEnv = jdk ? {...env, JAVA_HOME: jdk} : {...env};
      let command = '', args = [], resultEnv = commandEnv;
      if (issues.length === 0 && metadata.tool) {
        try {
          const built = buildSpringCommand({
            root, files, tool: metadata.tool, moduleDir, settingsRoot: metadata.settingsRoot,
            modulePath: metadata.modulePath, mainClass, jvmOptions: jvm.value, programArgs: program.value,
            profiles: profiles.value, env: commandEnv, cwdOverride: cwd
          });
          command = built.command; args = built.args; resultEnv = built.env; cwd = built.cwd;
        } catch (error) { issues.push(error.message); }
      }
      if (issues.length) {
        command = '';
        args = [];
      }
      const identity = ideaIdentity(metadata);
      const signature = JSON.stringify([profilesRaw, jvmRaw, programRaw, workingDirectory, altEnabled, altRaw,
        Object.keys(env).sort().map(key => [key, env[key]]), beforeLaunch]);
      if (!variants.has(identity)) variants.set(identity, new Map());
      const group = variants.get(identity);
      if (group.has(signature)) continue;
      const id = idFor('idea', [file, identity, signature]);
      const candidate = {
        id, kind: 'idea', name: configName, cwd, command, args, env: resultEnv,
        issues, notes, metadata
      };
      group.set(signature, candidate);
      candidates.push(candidate);
    }
  }
  for (const group of variants.values()) {
    if (group.size < 2) continue;
    for (const item of group.values()) {
      item.requiresSelection = true;
      item.metadata.ambiguousSource = true;
      item.notes.push('存在同名但设置不同的 IDEA 配置，请核对来源和环境后选择。');
    }
  }
  return candidates.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

module.exports = {discoverIdea, resolveMacros, ideaIdentity};
