'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {tempDir, writeFiles, JAVA_APP, POM} = require('./helpers');
const {discoverIdea, resolveMacros} = require('../idea');
const {discoverSpring} = require('../spring');

const mvnw = process.platform === 'win32' ? 'mvnw.cmd' : 'mvnw';
const gradlew = process.platform === 'win32' ? 'gradlew.bat' : 'gradlew';
const baseFiles = [
  'pom.xml', mvnw, 'app/pom.xml', 'app/app.iml',
  'app/src/main/java/com/example/App.java',
  '.idea/workspace.xml',
];

async function baseProject() {
  const root = await tempDir();
  await writeFiles(root, {
    'pom.xml': '<project><artifactId>parent</artifactId></project>',
    [mvnw]: '#!/bin/sh\n',
    'app/pom.xml': POM,
    'app/app.iml': '<module type="JAVA_MODULE" version="4"><component name="NewModuleRootManager"><content url="file://$PROJECT_DIR$/app" /></component></module>',
    'app/src/main/java/com/example/App.java': JAVA_APP('com.example', 'App'),
    '.idea/workspace.xml': '<project version="4" />',
  });
  return root;
}

function springConfig(extra = '', options = {}) {
  const {name = 'Orders', module = 'app', main = 'com.example.App', profiles = 'dev',
    vm = '-Xmx512m', program = '--server.port=8081', work = '$PROJECT_DIR$/app', env = '<env name="FOO" value="bar" />'} = options;
  return `<component name="ProjectRunConfigurationManager"><configuration default="false" name="${name}" type="SpringBootApplicationConfigurationType" factoryName="Spring Boot">
    <module name="${module}" />
    <option name="SPRING_BOOT_MAIN_CLASS" value="${main}" />
    <option name="ACTIVE_PROFILES" value="${profiles}" />
    <option name="VM_PARAMETERS" value="${vm}" />
    <option name="PROGRAM_PARAMETERS" value="${program}" />
    <option name="WORKING_DIRECTORY" value="${work}" />
    <envs>${env}</envs>
    <method v="2"><option name="Make" enabled="true" />${extra}</method>
  </configuration></component>`;
}

test('workspace.xml Spring Boot configuration maps module, options, env and mvnw', async () => {
  const root = await baseProject();
  await writeFiles(root, {'.idea/workspace.xml': `<project version="4"><component name="RunManager">${springConfig()}</component></project>`});
  const warnings = [];
  const candidates = await discoverIdea(root, baseFiles, [], warnings);
  assert.equal(candidates.length, 1);
  const [c] = candidates;
  assert.equal(c.kind, 'idea');
  assert.equal(c.name, 'Orders');
  assert.equal(c.cwd, 'app');
  assert.equal(c.command, `../${mvnw}`);
  assert.equal(c.metadata.tool, 'maven');
  assert.equal(c.metadata.moduleDir, 'app');
  assert.equal(c.metadata.mainClass, 'com.example.App');
  assert.equal(c.metadata.activeProfiles, 'dev');
  assert.equal(c.metadata.jvmOptions, '-Xmx512m');
  assert.equal(c.metadata.programArgs, '--server.port=8081');
  assert.equal(c.env.FOO, 'bar');
  assert.equal(c.env.SPRING_PROFILES_ACTIVE, 'dev');
  assert.ok(c.args.includes('-Dspring-boot.run.main-class=com.example.App'));
  assert.ok(c.args.includes('-Dspring-boot.run.jvmArguments=-Xmx512m'));
  assert.ok(c.args.includes('-Dspring-boot.run.arguments=--server.port=8081'));
  assert.deepEqual(c.issues, []);
  assert.deepEqual(warnings, []);
});

test('.run and runConfigurations files are read; duplicate workspace config is skipped', async () => {
  const root = await baseProject();
  await writeFiles(root, {
    '.run/Orders.run.xml': springConfig('', {name: 'Orders'}),
    '.idea/workspace.xml': `<project version="4"><component name="RunManager">${springConfig('', {name: 'Orders'})}</component></project>`,
    '.idea/runConfigurations/Other.xml': springConfig('', {name: 'Other', main: 'com.example.Other', profiles: 'local'}),
  });
  const files = [...baseFiles, '.run/Orders.run.xml', '.idea/runConfigurations/Other.xml'];
  const candidates = await discoverIdea(root, files, [], []);
  assert.equal(candidates.length, 2);
  assert.deepEqual(candidates.map(c => c.name).sort(), ['Orders', 'Other']);
});

test('unknown macros, unresolved modules and missing JDK block command generation with messages', async () => {
  const root = await baseProject();
  await writeFiles(root, {
    '.run/Broken.run.xml': springConfig('', {
      name: 'Broken', module: 'missing-module', vm: '-Dconfig=$UNKNOWN_MACRO$',
      work: '$PROJECT_DIR$/outside/../..', env: '<env name="TOKEN" value="$SECRET$" />',
    }).replace('<envs>', '<option name="ALTERNATIVE_JRE_PATH_ENABLED" value="true" /><option name="ALTERNATIVE_JRE_PATH" value="corretto-17" /><envs>'),
  });
  const candidates = await discoverIdea(root, [...baseFiles, '.run/Broken.run.xml'], [], []);
  assert.equal(candidates.length, 1);
  const c = candidates[0];
  assert.equal(c.command, '');
  const text = c.issues.join('\n');
  assert.match(text, /无法从项目文件解析 IDEA 模块/);
  assert.match(text, /JVM 参数 含无法解析的宏 \$UNKNOWN_MACRO\$/);
  assert.match(text, /环境变量 TOKEN 含无法解析的宏 \$SECRET\$/);
  assert.match(text, /IDEA 内部名称/);
  assert.equal(c.env.TOKEN, '$SECRET$');
});

test('unsupported before-launch task is reported; Make is accepted', async () => {
  const root = await baseProject();
  await writeFiles(root, {'.run/Task.run.xml': springConfig('<option name="Gradle.BeforeRunTask" enabled="true" tasks="classes" />', {name: 'Task'})});
  const candidates = await discoverIdea(root, [...baseFiles, '.run/Task.run.xml'], [], []);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].command, '');
  assert.match(candidates[0].issues.join('\n'), /不支持的启动前任务：Gradle\.BeforeRunTask/);
  assert.deepEqual(candidates[0].metadata.beforeLaunch, ['Make', 'Gradle.BeforeRunTask']);
});

test('existing absolute JDK directory becomes JAVA_HOME; missing directory is an issue', async () => {
  const root = await baseProject();
  const jdk = await tempDir('fake-jdk-');
  await writeFiles(jdk, {[process.platform === 'win32' ? 'bin/java.exe' : 'bin/java']: '#!/bin/sh\n'});
  await writeFiles(root, {
    '.run/Jdk.run.xml': springConfig('', {name: 'Jdk'}).replace('<envs>',
      `<option name="ALTERNATIVE_JRE_PATH_ENABLED" value="true" /><option name="ALTERNATIVE_JRE_PATH" value="${jdk}" /><envs>`),
    '.run/NoJdk.run.xml': springConfig('', {name: 'NoJdk'}).replace('<envs>',
      '<option name="ALTERNATIVE_JRE_PATH_ENABLED" value="true" /><option name="ALTERNATIVE_JRE_PATH" value="/definitely/no/such/jdk" /><envs>'),
  });
  const candidates = await discoverIdea(root, [...baseFiles, '.run/Jdk.run.xml', '.run/NoJdk.run.xml'], [], []);
  const jdkCandidate = candidates.find(c => c.name === 'Jdk');
  assert.deepEqual(jdkCandidate.issues, []);
  assert.equal(jdkCandidate.env.JAVA_HOME, jdk);
  assert.equal(jdkCandidate.metadata.jdk, jdk);
  const missing = candidates.find(c => c.name === 'NoJdk');
  assert.equal(missing.command, '');
  assert.match(missing.issues.join('\n'), /JDK 路径不存在/);
});

test('invalid XML produces a warning without blocking other files', async () => {
  const root = await baseProject();
  await writeFiles(root, {
    '.run/Bad.run.xml': '<component><configuration name="Bad"',
    '.run/Good.run.xml': springConfig('', {name: 'Good'}),
  });
  const warnings = [];
  const candidates = await discoverIdea(root, [...baseFiles, '.run/Bad.run.xml', '.run/Good.run.xml'], [], warnings);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].name, 'Good');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /无法解析 IDEA 配置文件 \.run\/Bad\.run\.xml/);
});

test('non-Spring configurations are ignored and Spring Boot without main class is an issue', async () => {
  const root = await baseProject();
  await writeFiles(root, {
    '.run/Plain.run.xml': '<component name="ProjectRunConfigurationManager"><configuration name="Plain" type="Application" factoryName="Application"><module name="app" /></configuration></component>',
    '.run/NoMain.run.xml': springConfig('', {name: 'NoMain', main: ''}),
  });
  const candidates = await discoverIdea(root, [...baseFiles, '.run/Plain.run.xml', '.run/NoMain.run.xml'], [], []);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].name, 'NoMain');
  assert.match(candidates[0].issues.join('\n'), /未指定 Spring Boot 启动类/);
  assert.equal(candidates[0].command, '');
});

test('Gradle module is detected from project files and bootRun is generated', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'settings.gradle': "include ':service'",
    [gradlew]: '#!/bin/sh\n',
    'service/build.gradle': 'plugins { id "org.springframework.boot" version "3.3.0" }\n',
    'service/src/main/java/com/example/Api.java': JAVA_APP('com.example', 'Api'),
    '.run/Api.run.xml': springConfig('', {name: 'Api', module: 'service', main: 'com.example.Api',
      vm: '', program: '--server.port=8081', work: '$MODULE_WORKING_DIR$'}),
  });
  const files = ['settings.gradle', gradlew, 'service/build.gradle',
    'service/src/main/java/com/example/Api.java', '.run/Api.run.xml'];
  const spring = await discoverSpring(root, files, []);
  const candidates = await discoverIdea(root, files, spring, []);
  assert.equal(candidates.length, 1);
  const [c] = candidates;
  assert.equal(c.metadata.tool, 'gradle');
  assert.equal(c.cwd, 'service');
  assert.equal(c.command, `../${gradlew}`);
  assert.ok(c.args.includes(':service:bootRun'));
  assert.ok(c.args.includes('-p', '..'));
  assert.ok(c.args.includes('--args=--server.port=8081'));
  assert.ok(!c.args.some(arg => arg.startsWith('-Pspring-boot.run')));
  assert.deepEqual(c.issues, []);
});

test('Gradle IDEA JVM options are reported as unsupported instead of being dropped', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'settings.gradle': "include ':service'",
    'service/build.gradle': 'plugins { id "org.springframework.boot" version "3.3.0" }\n',
    'service/src/main/java/com/example/Api.java': JAVA_APP('com.example', 'Api'),
    '.run/Api.run.xml': springConfig('', {name: 'Api', module: 'service', main: 'com.example.Api',
      work: '$MODULE_WORKING_DIR$'}),
  });
  const files = ['settings.gradle', 'service/build.gradle',
    'service/src/main/java/com/example/Api.java', '.run/Api.run.xml'];
  const spring = await discoverSpring(root, files, []);
  const [c] = await discoverIdea(root, files, spring, []);
  assert.equal(c.command, '');
  assert.match(c.issues.join('\n'), /JVM 参数/);
});

test('Gradle projectDir override is honored for IDEA module task paths', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'settings.gradle': "include ':app'\nproject(':app').projectDir = file('modules/app')\n",
    'gradlew': '#!/bin/sh\n',
    'modules/app/build.gradle': 'plugins { id "org.springframework.boot" version "3.3.0" }\n',
    'modules/app/src/main/java/com/example/App.java': JAVA_APP('com.example', 'App'),
    '.run/App.run.xml': springConfig('', {name: 'App', module: 'app', main: 'com.example.App',
      vm: '', program: '', work: '$PROJECT_DIR$'}),
  });
  const files = ['settings.gradle', 'gradlew', 'modules/app/build.gradle',
    'modules/app/src/main/java/com/example/App.java', '.run/App.run.xml'];
  const spring = await discoverSpring(root, files, []);
  const [c] = await discoverIdea(root, files, spring, []);
  assert.equal(c.metadata.moduleDir, 'modules/app');
  assert.equal(c.metadata.modulePath, ':app');
  assert.ok(c.args.includes(':app:bootRun'));
  assert.deepEqual(c.issues, []);
});

test('IDEA conflicting Profile and env never produce runnable commands, including empty overrides', async () => {
  const root = await baseProject();
  for (const value of ['prod', '', 'dev']) {
    await writeFiles(root, {'.idea/workspace.xml': springConfig('', {env: `<env name="SPRING_PROFILES_ACTIVE" value="${value}"/>`})});
    const [c] = await discoverIdea(root, baseFiles);
    assert.equal(c.env.SPRING_PROFILES_ACTIVE, value);
    if (value === 'dev') assert.deepEqual(c.issues, []);
    else {
      assert.equal(c.command, '');
      assert.match(c.issues.join(' '), /Profile.*冲突/);
    }
  }
});

test('IDEA handles included Gradle modules without a local build file', async () => {
  const root = await tempDir();
  const project = {'settings.gradle': "include ':service:web'", 'gradlew': '',
    'service/web/src/main/java/com/example/App.java': JAVA_APP('com.example', 'App'),
    '.run/Web.run.xml': springConfig('', {module:'web', vm:'', work:'$PROJECT_DIR$'})};
  await writeFiles(root, project);
  const files = Object.keys(project);
  const [c] = await discoverIdea(root, files, await discoverSpring(root, files));
  assert.deepEqual(c.issues, []);
  assert.ok(c.args.includes(':service:web:bootRun'));
});

test('IDEA working directory that does not exist is reported as an issue', async () => {
  const root = await baseProject();
  await writeFiles(root, {'.idea/workspace.xml': `<project version="4"><component name="RunManager">${
    springConfig('', {work: '$PROJECT_DIR$/missing'})}</component></project>`});
  const [c] = await discoverIdea(root, baseFiles, [], []);
  assert.match(c.issues.join('\n'), /工作目录不存在/);
  assert.equal(c.command, '');
});

test('resolveMacros resolves known project macros and reports unknown ones', () => {
  const result = resolveMacros('$PROJECT_DIR$/x $MODULE_WORKING_DIR$ $UNKNOWN$', '/repo', 'app');
  assert.equal(result.value, `/repo/x ${path.join('/repo', 'app')} $UNKNOWN$`);
  assert.deepEqual(result.unknown, ['$UNKNOWN$']);
});
