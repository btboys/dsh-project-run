'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {parseXml, child, children, text} = require('./xml');

const MAX_FILE = 1024 * 1024;
const MAX_SOURCE_FILES = 4000;

function posix(value) {
  return value.split(path.sep).join('/');
}

function parentDir(dir) {
  if (!dir || dir === '.') return null;
  const parent = path.posix.dirname(dir);
  return parent === '' ? '.' : parent;
}

function idFor(prefix, parts) {
  return `${prefix}-${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)}`;
}

function moduleLabel(root, moduleDir) {
  return moduleDir === '.' ? path.basename(path.resolve(root)) : moduleDir;
}

function springName(label, mainClass, duplicateSimple) {
  const simple = mainClass.split('.').pop();
  return `${label} · ${duplicateSimple ? mainClass : simple}`;
}

async function readSmall(root, rel) {
  const target = path.join(root, rel);
  if ((await fs.stat(target)).size > MAX_FILE) throw new Error('文件超过大小上限');
  return fs.readFile(target, 'utf8');
}

function walk(node, name, out = []) {
  if (!node) return out;
  if (node.name === name) out.push(node);
  for (const item of node.children) walk(item, name, out);
  return out;
}

function stripComments(source) {
  let out = '', i = 0, state = 'code';
  while (i < source.length) {
    const c = source[i], next = source[i + 1];
    if (state === 'code') {
      if (c === '/' && next === '/') { state = 'line'; i += 2; continue; }
      if (c === '/' && next === '*') { state = 'block'; i += 2; continue; }
      if (c === '"' || c === "'" || c === '`') { state = c; out += c; i++; continue; }
      out += c; i++; continue;
    }
    if (state === 'line') {
      if (c === '\n') { out += '\n'; state = 'code'; }
      i++; continue;
    }
    if (state === 'block') {
      if (c === '*' && next === '/') { state = 'code'; i += 2; continue; }
      if (c === '\n') out += '\n';
      i++; continue;
    }
    out += c;
    if (c === '\\') { if (source[i + 1] !== undefined) out += source[i + 1]; i += 2; continue; }
    if (c === state) state = 'code';
    i++;
  }
  return out;
}

function braceDepthAt(source, position) {
  let depth = 0, state = 'code';
  for (let i = 0; i < position; i++) {
    const c = source[i];
    if (state === 'code') {
      if (c === '"' || c === "'" || c === '`') state = c;
      else if (c === '{') depth++;
      else if (c === '}') depth = Math.max(0, depth - 1);
    } else {
      if (c === '\\') { i++; continue; }
      if (c === state) state = 'code';
    }
  }
  return depth;
}

function packageOf(source) {
  const match = /\bpackage\s+([A-Za-z_][\w.]*)/.exec(source);
  return match ? match[1] : '';
}

function javaMainClass(source, file) {
  const regex = /\bstatic\s+(?:[A-Za-z_]\w*\s+)*void\s+main\s*\(([^)]*)\)/g;
  for (const match of source.matchAll(regex)) {
    if (!/\bString\b/.test(match[1]) || !/(\[\s*\]|\.\.\.)/.test(match[1])) continue;
    const pkg = packageOf(source), name = path.posix.basename(file, '.java');
    if (!/^[A-Za-z_]\w*$/.test(name)) continue;
    return pkg ? `${pkg}.${name}` : name;
  }
  return null;
}

function kotlinMainClass(source, file) {
  const regex = /\bfun\s+main\s*\(/g;
  let unsupported = false;
  for (const match of source.matchAll(regex)) {
    const depth = braceDepthAt(source, match.index);
    const pkg = packageOf(source);
    if (depth === 0) {
      const jvmName = /^\s*@file:\s*(?:kotlin\.jvm\.)?JvmName\(\s*"([A-Za-z_]\w*)"\s*\)/m.exec(source.slice(0, match.index));
      const base = path.posix.basename(file, '.kt').replace(/[^A-Za-z0-9_]/g, '_');
      const name = jvmName ? jvmName[1] : `${base}Kt`;
      return {mainClass: pkg ? `${pkg}.${name}` : name, unsupported: false};
    }
    const before = source.slice(Math.max(0, match.index - 160), match.index);
    if (!/@JvmStatic\b/.test(before)) { unsupported = true; continue; }
    let type = null;
    for (const decl of source.slice(0, match.index).matchAll(/\b(?:object|class)\s+([A-Za-z_]\w*)/g)) type = decl[1];
    if (!type) { unsupported = true; continue; }
    const name = pkg ? `${pkg}.${type}` : type;
    return {mainClass: name, unsupported: false};
  }
  return {mainClass: null, unsupported};
}

function analyzeSource(source, file) {
  const stripped = stripComments(source);
  const spring = /@SpringBootApplication\b|SpringApplication\.run\s*\(|runApplication\s*</.test(stripped);
  if (!spring) return {mainClass: null, unsupported: false};
  if (file.endsWith('.java')) {
    const mainClass = javaMainClass(stripped, file);
    return {mainClass, unsupported: false};
  }
  return kotlinMainClass(stripped, file);
}

function parseQuotedList(source) {
  const values = [];
  for (const match of source.matchAll(/'([^']+)'|"([^"]+)"/g)) values.push(match[1] || match[2]);
  return values;
}

function settingsIncludes(source) {
  source = stripComments(source);
  const overrides = new Map();
  const overrideRegex = /\bproject\s*\(\s*['"](:[^'"]+)['"]\s*\)\s*\.projectDir\s*=\s*(?:(?:new\s+)?[Ff]ile\s*\(\s*(?:(?:settingsDir|rootDir|rootProject\.projectDir)\s*,\s*)?)?['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(overrideRegex)) {
    if (match[2].includes('$') || path.win32.isAbsolute(match[2])) continue;
    const dir = path.posix.normalize(match[2].replace(/\\/g, '/').replace(/^\.\//, ''));
    if (dir && !dir.startsWith('/') && !dir.split('/').includes('..')) overrides.set(match[1], dir);
  }
  const result = [];
  const regex = /\binclude\s*(?:\(\s*)?((?:['"][^'"]+['"]\s*,?\s*)+)/g;
  for (const match of source.matchAll(regex)) {
    for (const raw of parseQuotedList(match[1])) {
      const gradlePath = raw.startsWith(':') ? raw : `:${raw}`;
      const cleaned = overrides.get(gradlePath) || raw.replace(/^:+/, '').replace(/:/g, '/');
      if (!cleaned || cleaned.split('/').includes('..')) continue;
      result.push({dir: cleaned, gradlePath});
    }
  }
  return result;
}

async function readMavenProperties(root, pomDirs, moduleDir, warnings) {
  const properties = new Map();
  const mainClasses = [];
  for (let dir = moduleDir; dir !== null; dir = parentDir(dir)) {
    if (!pomDirs.has(dir)) continue;
    const file = dir === '.' ? 'pom.xml' : `${dir}/pom.xml`;
    let tree;
    try { tree = parseXml(await readSmall(root, file)); }
    catch (error) { warnings.push(`无法解析 ${file}：${error.message}`); continue; }
    const props = child(tree, 'project') && child(child(tree, 'project'), 'properties');
    for (const prop of props ? props.children : []) {
      if (!properties.has(prop.name)) properties.set(prop.name, text(prop));
    }
    for (const plugin of walk(tree, 'plugin')) {
      if (text(child(plugin, 'artifactId')) !== 'spring-boot-maven-plugin') continue;
      const config = child(plugin, 'configuration');
      const main = child(config, 'mainClass');
      if (main) mainClasses.push({value: text(main), file});
    }
  }
  const resolve = value => value.replace(/\$\{([^}]+)\}/g, (whole, name) => {
    const key = name.trim();
    return properties.has(key) ? properties.get(key) : whole;
  });
  for (const item of mainClasses) {
    const value = resolve(item.value);
    if (value.includes('${')) return {mainClass: value, issue: `${item.file} 的 mainClass 含无法解析的属性 ${value}。`};
    return {mainClass: value, issue: null};
  }
  return {mainClass: null, issue: null};
}

function readGradleMainClass(source) {
  const stripped = stripComments(source);
  // Track block ownership without treating braces or task declarations in strings as code.
  const scopes = [];
  const tokens = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:springBoot|bootRun|bootJar|bootWar|named(?:<\w+>)?\s*\(\s*['"]boot(?:Run|Jar|War)['"]\s*\))\s*(?:\{|\.\s*mainClass\b)|[{}]|\bmainClass\b/g;
  for (const {0: token, index} of stripped.matchAll(tokens)) {
    if (token === '}') scopes.pop();
    else if (token.endsWith('{')) scopes.push(token !== '{');
    else if (token.endsWith('mainClass') && (token !== 'mainClass' || scopes.at(-1))) {
      const value = /^\s*(?:=\s*|\.set\s*\(\s*)['"]([A-Za-z_][\w.]*)['"]/.exec(stripped.slice(index + token.length));
      if (value) return {mainClass: value[1], issue: null};
      return {mainClass: null, issue: 'Gradle 中的 mainClass 声明无法静态解析，请手动填写启动类。'};
    }
  }
  return {mainClass: null, issue: null};
}

function commandFor(options) {
  const {root, files, tool, moduleDir, mainClass, jvmOptions = '', programArgs = '',
    profiles = '', env = {}, cwdOverride, platform = process.platform} = options;
  const fileSet = new Set(files);
  const cwd = cwdOverride || (tool === 'gradle' ? (options.settingsRoot || moduleDir) : moduleDir);
  const cwdAbs = path.join(root, cwd);
  const resolvedEnv = {...env};
  if (profiles && !Object.hasOwn(resolvedEnv, 'SPRING_PROFILES_ACTIVE')) {
    resolvedEnv.SPRING_PROFILES_ACTIVE = profiles;
  }
  const wrapper = name => {
    for (let dir = moduleDir; dir !== null; dir = parentDir(dir)) {
      const candidate = dir === '.' ? name : `${dir}/${name}`;
      if (fileSet.has(candidate)) return path.join(root, candidate);
    }
    return null;
  };
  const relativeCommand = wrapperAbs => {
    const rel = posix(path.relative(cwdAbs, wrapperAbs));
    return rel.startsWith('.') ? rel : `./${rel}`;
  };
  const portablePath = abs => posix(path.relative(cwdAbs, abs)) || '.';
  if (tool === 'maven') {
    const pomAbs = path.join(root, moduleDir, 'pom.xml');
    const args = ['-f', portablePath(pomAbs), `-Dspring-boot.run.main-class=${mainClass}`];
    if (jvmOptions.trim()) args.push(`-Dspring-boot.run.jvmArguments=${jvmOptions.trim()}`);
    if (programArgs.trim()) args.push(`-Dspring-boot.run.arguments=${programArgs.trim()}`);
    args.push('spring-boot:run');
    const wrapperAbs = wrapper(platform === 'win32' ? 'mvnw.cmd' : 'mvnw');
    return {cwd, command: wrapperAbs ? relativeCommand(wrapperAbs) : 'mvn', args, env: resolvedEnv};
  }
  if (tool === 'gradle') {
    const settingsRoot = options.settingsRoot || moduleDir;
    const task = !options.modulePath || options.modulePath === ':' ? 'bootRun'
      : `${options.modulePath}:bootRun`;
    if (jvmOptions.trim()) {
      throw new Error('Gradle bootRun 不能通过命令行传入 JVM 参数，请写入 build.gradle 的 bootRun 配置，或改用 Maven 运行。');
    }
    const settingsAbs = path.join(root, settingsRoot);
    const args = [];
    if (settingsAbs !== cwdAbs) args.push('-p', portablePath(settingsAbs));
    args.push('--console=plain', task);
    if (programArgs.trim()) args.push(`--args=${programArgs.trim()}`);
    const wrapperAbs = wrapper(platform === 'win32' ? 'gradlew.bat' : 'gradlew');
    return {cwd, command: wrapperAbs ? relativeCommand(wrapperAbs) : 'gradle', args, env: resolvedEnv};
  }
  throw new Error(`Unsupported build tool: ${tool}`);
}

async function discoverSpring(root, files, warnings = []) {
  const fileSet = new Set(files);
  const pomDirs = new Set(), gradleBuildDirs = new Set(), settingsDirs = new Set();
  const included = new Map();

  for (const file of files) {
    const dir = path.posix.dirname(file), name = path.posix.basename(file);
    if (name === 'pom.xml') pomDirs.add(dir);
    else if (name === 'build.gradle' || name === 'build.gradle.kts') gradleBuildDirs.add(dir);
    else if (name === 'settings.gradle' || name === 'settings.gradle.kts') settingsDirs.add(dir);
  }

  for (const settingsDir of settingsDirs) {
    for (const name of ['settings.gradle', 'settings.gradle.kts']) {
      const file = settingsDir === '.' ? name : `${settingsDir}/${name}`;
      if (!fileSet.has(file)) continue;
      let source;
      try { source = await readSmall(root, file); }
      catch (error) { warnings.push(`无法读取 ${file}：${error.message}`); continue; }
      for (const item of settingsIncludes(source)) {
        const dir = posix(path.posix.normalize(path.posix.join(settingsDir, item.dir)));
        if (dir.startsWith('../')) continue;
        if (!included.has(dir)) included.set(dir, {settingsRoot: settingsDir, gradlePath: item.gradlePath});
      }
    }
  }

  const gradleModuleDirs = new Set([...gradleBuildDirs, ...settingsDirs, ...included.keys()]);
  const moduleCache = new Map();

  function toolsAt(dir) {
    const tools = [];
    if (pomDirs.has(dir)) tools.push('maven');
    if (gradleModuleDirs.has(dir)) tools.push('gradle');
    return tools;
  }

  async function moduleInfo(dir, sourceFile) {
    if (moduleCache.has(dir)) return moduleCache.get(dir);
    const tools = toolsAt(dir);
    let info;
    if (tools.length === 0) {
      info = {tool: 'none', moduleDir: dir, issues: [`无法为 ${sourceFile || dir} 定位 Maven/Gradle 模块。`]};
    } else if (tools.length > 1) {
      info = {tool: 'ambiguous', moduleDir: dir, issues: [`目录 ${dir} 同时存在 Maven 与 Gradle 构建描述，无法自动识别构建工具。`]};
    } else if (tools[0] === 'maven') {
      info = {tool: 'maven', moduleDir: dir, issues: []};
      try { info.explicit = await readMavenProperties(root, pomDirs, dir, warnings); }
      catch (error) { info.issues.push(`无法解析 Maven 配置：${error.message}`); }
    } else {
      let settingsRoot = null;
      for (let at = dir; at !== null; at = parentDir(at)) {
        if (settingsDirs.has(at)) { settingsRoot = at; break; }
      }
      let modulePath = ':';
      if (settingsRoot !== null) {
        const declared = included.get(dir);
        if (declared && declared.settingsRoot === settingsRoot) modulePath = declared.gradlePath;
        else if (dir !== settingsRoot) {
          const relative = path.posix.relative(settingsRoot, dir);
          modulePath = `:${relative.split('/').join(':')}`;
        }
      }
      info = {tool: 'gradle', moduleDir: dir, settingsRoot: settingsRoot || dir, modulePath, issues: []};
      const hasGroovy = fileSet.has(dir === '.' ? 'build.gradle' : `${dir}/build.gradle`);
      const hasKotlin = fileSet.has(dir === '.' ? 'build.gradle.kts' : `${dir}/build.gradle.kts`);
      if (hasGroovy && hasKotlin) info.issues.push(`目录 ${dir} 同时存在 build.gradle 与 build.gradle.kts，无法确认 Gradle 构建描述。`);
      const buildFile = hasKotlin
        ? (dir === '.' ? 'build.gradle.kts' : `${dir}/build.gradle.kts`)
        : (dir === '.' ? 'build.gradle' : `${dir}/build.gradle`);
      if (fileSet.has(buildFile)) {
        try {
          const explicit = readGradleMainClass(await readSmall(root, buildFile));
          info.explicit = explicit;
          if (explicit.issue) info.issues.push(`${buildFile}：${explicit.issue}`);
        } catch (error) { info.issues.push(`无法读取 ${buildFile}：${error.message}`); }
      }
    }
    moduleCache.set(dir, info);
    return info;
  }

  function moduleDirForSource(file) {
    const start = path.posix.dirname(file);
    for (let dir = start; dir !== null; dir = parentDir(dir)) {
      if (toolsAt(dir).length > 0) return dir;
    }
    return null;
  }

  const sourceMains = new Map(), excludedSpringFiles = new Map();
  let parsedSources = 0;
  for (const file of files) {
    if (!/\.(java|kt)$/.test(file) || !/(^|\/)src\/main\//.test(file)) continue;
    if (parsedSources >= MAX_SOURCE_FILES) {
      warnings.push(`Spring 启动类扫描达到 ${MAX_SOURCE_FILES} 个生产源码文件上限，其余文件未检查。`);
      break;
    }
    parsedSources++;
    let source;
    try { source = await readSmall(root, file); }
    catch (error) { warnings.push(`无法读取 ${file}：${error.message}`); continue; }
    const found = analyzeSource(source, file);
    if (found.unsupported && !found.mainClass) {
      warnings.push(`${file} 的 Kotlin main 入口形式暂不支持，请手动配置。`);
      continue;
    }
    if (!found.mainClass) continue;
    const dir = moduleDirForSource(file);
    if (dir === null) {
      if (!excludedSpringFiles.has('__none__')) excludedSpringFiles.set('__none__', []);
      excludedSpringFiles.get('__none__').push({mainClass: found.mainClass, file});
      continue;
    }
    const relative = path.posix.relative(dir, file);
    if (!relative.startsWith('src/main/')) {
      warnings.push(`${file} 不在模块 ${dir} 的默认源码目录中，请核对自定义源码目录并手动配置。`);
      continue;
    }
    if (!sourceMains.has(dir)) sourceMains.set(dir, []);
    sourceMains.get(dir).push({mainClass: found.mainClass, file});
  }

  const candidates = [];
  const add = (info, mainClass, explicit, sourceList, duplicateSimple = false) => {
    const label = moduleLabel(root, info.moduleDir);
    const issues = [...info.issues];
    if (explicit && explicit.issue) issues.push(explicit.issue);
    if (explicit && !explicit.issue && !sourceList.some(s => s.mainClass === explicit.mainClass)) {
      issues.push(`声明的启动类 ${explicit.mainClass} 未在模块生产源码中找到可执行 main 入口。`);
    }
    if (info.tool === 'gradle' && !explicit && issues.length === 0 &&
        new Set(sourceList.map(s => s.mainClass)).size > 1) {
      issues.push('Gradle bootRun 不能从命令行指定启动类；模块有多个启动入口，请在 build.gradle 中声明 mainClass 或改用 Maven 运行。');
    }
    const safeMain = mainClass || '未识别的启动类';
    let command = '', args = [], cwd = info.moduleDir, env = {};
    if (issues.length === 0 && safeMain !== '未识别的启动类') {
      try {
        ({command, args, cwd, env} = commandFor({
          root, files, tool: info.tool, moduleDir: info.moduleDir,
          settingsRoot: info.settingsRoot, modulePath: info.modulePath, mainClass
        }));
      } catch (error) { issues.push(error.message); }
    }
    const evidence = explicit ? 'build descriptor' : 'source';
    candidates.push({
      id: idFor('spring', [info.moduleDir, mainClass || safeMain]),
      kind: 'spring', name: springName(label, safeMain, duplicateSimple), cwd, command, args, env, issues,
      metadata: {
        tool: info.tool, moduleDir: info.moduleDir, modulePath: info.modulePath || null,
        settingsRoot: info.settingsRoot || null, mainClass: mainClass || null, evidence,
        sourceFile: explicit ? null : (sourceList[0] && sourceList[0].file) || null
      }
    });
  };

  const moduleDirs = new Set([...pomDirs, ...gradleBuildDirs, ...sourceMains.keys()]);
  for (const dir of moduleDirs) {
    const info = await moduleInfo(dir, sourceMains.get(dir)?.[0]?.file || dir);
    const explicit = info.explicit && info.explicit.mainClass ? info.explicit : null;
    const sources = sourceMains.get(dir) || [];
    if (explicit) {
      add(info, explicit.mainClass, info.explicit, sources);
      continue;
    }
    const unique = [...new Map(sources.map(s => [s.mainClass, s])).values()];
    if (unique.length === 0) {
      if (info.explicit?.issue) add(info, null, null, sources);
      continue;
    }
    const simpleCounts = new Map();
    for (const item of unique) {
      const simple = item.mainClass.split('.').pop();
      simpleCounts.set(simple, (simpleCounts.get(simple) || 0) + 1);
    }
    for (const item of unique) {
      add(info, item.mainClass, null, unique, simpleCounts.get(item.mainClass.split('.').pop()) > 1);
    }
    if (unique.length > 1) {
      for (const candidate of candidates.filter(c => c.metadata && c.metadata.moduleDir === dir)) {
        candidate.requiresSelection = true;
        candidate.notes = [`模块 ${moduleLabel(root, dir)} 发现多个启动入口，请选择要运行的配置。`];
      }
    }
  }

  const orphanSources = excludedSpringFiles.get('__none__') || [];
  const orphans = new Map();
  for (const item of orphanSources) {
    if (!orphans.has(item.mainClass)) orphans.set(item.mainClass, []);
    orphans.get(item.mainClass).push(item);
  }
  const orphanSimpleCounts = new Map();
  for (const mainClass of orphans.keys()) {
    const simple = mainClass.split('.').pop();
    orphanSimpleCounts.set(simple, (orphanSimpleCounts.get(simple) || 0) + 1);
  }
  for (const [mainClass, items] of orphans) {
    const info = {tool: 'none', moduleDir: '.', issues: [`无法为 ${items[0].file} 定位 Maven/Gradle 模块。`]};
    add(info, mainClass, null, items, orphanSimpleCounts.get(mainClass.split('.').pop()) > 1);
  }

  return candidates.sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = {
  discoverSpring, commandFor, buildSpringCommand: commandFor, analyzeSource,
  settingsIncludes, stripComments, moduleLabel, springName, idFor, posix
};
