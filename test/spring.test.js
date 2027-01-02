'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {tempDir, writeFiles, JAVA_APP, KOTLIN_APP, POM} = require('./helpers');
const {discoverSpring, commandFor, analyzeSource, settingsIncludes} = require('../spring');

test('task paths ignore commented settings and resolve Groovy and Kotlin root aliases', () => {
  for (const expr of ["new File(rootDir, 'modules/api')", 'File(settingsDir, "modules/api")',
    "new File(rootProject.projectDir, 'modules/api')", "file('modules/api')"]) {
    assert.deepEqual(settingsIncludes(`// include ':old'
      /* include ':legacy' */ include(":api")
      project(":api").projectDir = ${expr}
      // project(':api').projectDir = file('old')`), [{dir: 'modules/api', gradlePath: ':api'}]);
  }
});

test('Kotlin JVM file name survives a long import list', () => {
  const source = `@file:JvmName("Launcher")\npackage demo\n${'import kotlin.collections.*\n'.repeat(20)}
    @SpringBootApplication class Demo\nfun main() { runApplication<Demo>() }`;
  assert.equal(analyzeSource(source, 'Demo.kt').mainClass, 'demo.Launcher');
});

test('only Spring Boot Gradle scopes select an explicit main, with one issue for dynamic values', async () => {
  const root = await tempDir();
  const other = `tasks.register('tool', JavaExec) { mainClass = 'demo.Tool' }`;
  const app = 'src/main/java/demo/App.java';
  for (const scope of ['', 'springBoot', 'tasks.named<BootRun>("bootRun")', 'bootRun']) {
    const boot = scope ? `${scope} { mainClass.set("demo.App") }` : '';
    await writeFiles(root, {'build.gradle': `${other}\n${boot}`, [app]: JAVA_APP('demo', 'App')});
    const [candidate] = await discoverSpring(root, ['build.gradle', app]);
    assert.equal(candidate.metadata.mainClass, 'demo.App');
    assert.equal(candidate.metadata.evidence, scope ? 'build descriptor' : 'source');
    assert.deepEqual(candidate.issues, []);
  }
  await writeFiles(root, {'build.gradle': 'springBoot { mainClass.set(project.property("app")) }'});
  const [dynamic] = await discoverSpring(root, ['build.gradle']);
  assert.equal(dynamic.issues.length, 1);
});

test('nested example sources do not turn a single root entry into a multiple choice', async () => {
  const root = await tempDir();
  const files = {'pom.xml': POM, 'src/main/java/demo/App.java': JAVA_APP('demo', 'App'),
    'examples/demo/src/main/java/demo/Other.java': JAVA_APP('demo', 'Other')};
  await writeFiles(root, files);
  const warnings = [];
  const candidates = await discoverSpring(root, Object.keys(files), warnings);
  assert.deepEqual(candidates.map(c => c.metadata.mainClass), ['demo.App']);
  assert.ok(!candidates[0].requiresSelection);
  assert.match(warnings.join(' '), /examples\/demo/);
});

test('commandFor selects the native wrapper by platform, or falls back to PATH', () => {
  const files = ['mvnw', 'mvnw.cmd', 'gradlew', 'gradlew.bat'];
  for (const [tool, posix, windows, fallback] of [['maven', 'mvnw', 'mvnw.cmd', 'mvn'], ['gradle', 'gradlew', 'gradlew.bat', 'gradle']]) {
    const base = {root: '/project', moduleDir: 'app', tool, files, mainClass: 'demo.App'};
    assert.equal(commandFor({...base, platform: 'win32'}).command, `../${windows}`);
    assert.equal(commandFor({...base, platform: 'linux'}).command, `../${posix}`);
    assert.equal(commandFor({...base, platform: 'win32', files: [posix]}).command, fallback);
  }
});

const mvnw = process.platform === 'win32' ? 'mvnw.cmd' : 'mvnw';
const gradlew = process.platform === 'win32' ? 'gradlew.bat' : 'gradlew';

test('Maven multi-module source is auto-configured with the root wrapper', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'pom.xml': '<project><artifactId>parent</artifactId></project>',
    [mvnw]: '#!/bin/sh\n',
    'app/pom.xml': POM,
    'app/src/main/java/com/example/order/OrderApplication.java': JAVA_APP('com.example.order', 'OrderApplication'),
  });
  const warnings = [];
  const files = [mvnw, 'pom.xml', 'app/pom.xml', 'app/src/main/java/com/example/order/OrderApplication.java'];
  const candidates = await discoverSpring(root, files, warnings);
  assert.equal(candidates.length, 1);
  const [candidate] = candidates;
  assert.equal(candidate.kind, 'spring');
  assert.equal(candidate.name, 'app · OrderApplication');
  assert.equal(candidate.cwd, 'app');
  assert.equal(candidate.command, `../${mvnw}`);
  assert.deepEqual(candidate.args, ['-f', 'pom.xml', '-Dspring-boot.run.main-class=com.example.order.OrderApplication', 'spring-boot:run']);
  assert.deepEqual(candidate.issues, []);
  assert.equal(candidate.metadata.tool, 'maven');
  assert.equal(candidate.metadata.evidence, 'source');
  assert.deepEqual(warnings, []);
});

test('Gradle multi-module Kotlin top-level main uses bootRun and JVM file class', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'settings.gradle': "rootProject.name = 'demo'\ninclude ':api'\n",
    'build.gradle': "plugins { id 'org.springframework.boot' version '3.3.0' }\n",
    [gradlew]: '#!/bin/sh\n',
    'api/build.gradle': "plugins { id 'org.springframework.boot' version '3.3.0' }\n",
    'api/src/main/kotlin/com/example/ApiApplication.kt': KOTLIN_APP('com.example', 'ApiApplication'),
  });
  const files = ['settings.gradle', 'build.gradle', gradlew, 'api/build.gradle', 'api/src/main/kotlin/com/example/ApiApplication.kt'];
  const candidates = await discoverSpring(root, files, []);
  assert.equal(candidates.length, 1);
  const [candidate] = candidates;
  assert.equal(candidate.name, 'api · ApiApplicationKt');
  assert.ok(!candidate.name.includes('com.example'));
  assert.equal(candidate.cwd, '.');
  assert.equal(candidate.command, `./${gradlew}`);
  assert.ok(candidate.args.includes(':api:bootRun'));
  assert.ok(!candidate.args.some(arg => arg.startsWith('-Pspring-boot.run')));
  assert.equal(candidate.metadata.tool, 'gradle');
  assert.deepEqual(candidate.issues, []);
});

test('Gradle projectDir override maps module to declared task path', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'settings.gradle': "include ':app'\nproject(':app').projectDir = file('modules/app')\n",
    [gradlew]: '#!/bin/sh\n',
    'modules/app/build.gradle': "plugins { id 'org.springframework.boot' version '3.3.0' }\n",
    'modules/app/src/main/java/com/example/App.java': JAVA_APP('com.example', 'App'),
  });
  const files = ['settings.gradle', gradlew, 'modules/app/build.gradle',
    'modules/app/src/main/java/com/example/App.java'];
  const candidates = await discoverSpring(root, files, []);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].metadata.moduleDir, 'modules/app');
  assert.equal(candidates[0].metadata.modulePath, ':app');
  assert.ok(candidates[0].args.includes(':app:bootRun'));
  assert.equal(candidates[0].cwd, '.');
  assert.equal(candidates[0].command, `./${gradlew}`);
  assert.deepEqual(candidates[0].issues, []);
});

test('Gradle module with multiple main entries is flagged instead of passing an ignored flag', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'settings.gradle': "include ':app'",
    'app/build.gradle': "plugins { id 'org.springframework.boot' version '3.3.0' }\n",
    'app/src/main/java/com/example/One.java': JAVA_APP('com.example', 'One'),
    'app/src/main/java/com/example/Two.java': JAVA_APP('com.example', 'Two'),
  });
  const files = ['settings.gradle', 'app/build.gradle',
    'app/src/main/java/com/example/One.java', 'app/src/main/java/com/example/Two.java'];
  const candidates = await discoverSpring(root, files, []);
  assert.equal(candidates.length, 2);
  assert.ok(candidates.every(c => c.command === ''));
  assert.ok(candidates.every(c => /不能从命令行指定启动类/.test(c.issues.join('\n'))));
});

test('duplicate simple main class names across packages stay distinguishable', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'settings.gradle': "include ':app'",
    'app/build.gradle': "plugins { id 'org.springframework.boot' version '3.3.0' }\n",
    'app/src/main/java/com/a/App.java': JAVA_APP('com.a', 'App'),
    'app/src/main/java/com/b/App.java': JAVA_APP('com.b', 'App'),
  });
  const files = ['settings.gradle', 'app/build.gradle',
    'app/src/main/java/com/a/App.java', 'app/src/main/java/com/b/App.java'];
  const candidates = await discoverSpring(root, files, []);
  assert.deepEqual(candidates.map(candidate => candidate.name).sort(), ['app · com.a.App', 'app · com.b.App']);
});

test('Maven explicit mainClass overrides multiple sources and resolves properties', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'pom.xml': `<project><artifactId>demo</artifactId><properties><start-class>com.example.Chosen</start-class></properties>
      <build><plugins><plugin><artifactId>spring-boot-maven-plugin</artifactId>
      <configuration><mainClass>\${start-class}</mainClass></configuration></plugin></plugins></build></project>`,
    'src/main/java/com/example/Chosen.java': JAVA_APP('com.example', 'Chosen'),
    'src/main/java/com/example/Other.java': JAVA_APP('com.example', 'Other'),
  });
  const candidates = await discoverSpring(root, ['pom.xml',
    'src/main/java/com/example/Chosen.java', 'src/main/java/com/example/Other.java'], []);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].metadata.mainClass, 'com.example.Chosen');
  assert.equal(candidates[0].metadata.evidence, 'build descriptor');
  assert.equal(candidates[0].command, 'mvn');
});

test('conflicting build descriptors and missing descriptors produce explicit issues', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'pom.xml': POM,
    'build.gradle': '',
    'src/main/java/com/example/App.java': JAVA_APP('com.example', 'App'),
  });
  const listed = await discoverSpring(root, ['pom.xml', 'build.gradle', 'src/main/java/com/example/App.java'], []);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].command, '');
  assert.match(listed[0].issues.join('\n'), /同时存在 Maven 与 Gradle/);

  const orphan = await tempDir();
  await writeFiles(orphan, {'src/main/java/com/example/App.java': JAVA_APP('com.example', 'App')});
  const orphans = await discoverSpring(orphan, ['src/main/java/com/example/App.java'], []);
  assert.equal(orphans.length, 1);
  assert.match(orphans[0].issues.join('\n'), /定位 Maven\/Gradle 模块/);
});

test('non-Spring main classes are ignored and Spring files without main do not generate entries', () => {
  assert.equal(analyzeSource('class Plain { public static void main(String[] args) {} }', 'a/Plain.java').mainClass, null);
  assert.equal(analyzeSource('@SpringBootApplication class App {}', 'a/App.java').mainClass, null);
});

test('Kotlin object main with JvmStatic is recognized', () => {
  const source = `package com.example
@SpringBootApplication
object Application {
  @JvmStatic fun main(args: Array<String>) { SpringApplication.run(Application::class.java, *args) }
}`;
  assert.equal(analyzeSource(source, 'a/Application.kt').mainClass, 'com.example.Application');
});

test('Gradle module included by settings without its own build file is resolved', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'settings.gradle.kts': 'include(":service:web")',
    [gradlew]: '#!/bin/sh\n',
    'service/web/src/main/java/com/example/Web.java': JAVA_APP('com.example', 'Web'),
  });
  const files = ['settings.gradle.kts', gradlew, 'service/web/src/main/java/com/example/Web.java'];
  const candidates = await discoverSpring(root, files, []);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].metadata.moduleDir, 'service/web');
  assert.equal(candidates[0].metadata.modulePath, ':service:web');
  assert.ok(candidates[0].args.includes(':service:web:bootRun'));
  assert.equal(candidates[0].cwd, '.');
});

test('multiple executable entries in one module are marked for selection', async () => {
  const root = await tempDir();
  await writeFiles(root, {
    'pom.xml': POM,
    'src/main/java/com/example/One.java': JAVA_APP('com.example', 'One'),
    'src/main/java/com/example/Two.java': JAVA_APP('com.example', 'Two'),
  });
  const candidates = await discoverSpring(root, ['pom.xml',
    'src/main/java/com/example/One.java', 'src/main/java/com/example/Two.java'], []);
  assert.equal(candidates.length, 2);
  assert.ok(candidates.every(c => c.requiresSelection === true));
  assert.ok(candidates.every(c => c.command === 'mvn'));
});

test('commandFor maps IDEA options to Maven properties and Gradle --args', () => {
  const base = {root: '/tmp/project', files: ['pom.xml', mvnw, 'build.gradle', gradlew, 'app/pom.xml', 'app/build.gradle'],
    moduleDir: 'app', mainClass: 'com.example.App', jvmOptions: '-Xmx256m -Dfoo=bar',
    programArgs: '--server.port=9090 --name="hello world"', profiles: 'dev,local', env: {A: '1'}};
  const maven = commandFor({...base, tool: 'maven'});
  assert.equal(maven.cwd, 'app');
  assert.equal(maven.command, `../${mvnw}`);
  assert.ok(maven.args.includes('-Dspring-boot.run.jvmArguments=-Xmx256m -Dfoo=bar'));
  assert.ok(maven.args.includes('-Dspring-boot.run.arguments=--server.port=9090 --name="hello world"'));
  assert.equal(maven.env.SPRING_PROFILES_ACTIVE, 'dev,local');
  assert.equal(maven.env.A, '1');

  const gradle = commandFor({...base, jvmOptions: '', tool: 'gradle', settingsRoot: '.', modulePath: ':app'});
  assert.equal(gradle.cwd, '.');
  assert.equal(gradle.command, `./${gradlew}`);
  assert.ok(gradle.args.includes(':app:bootRun'));
  assert.ok(gradle.args.includes('--args=--server.port=9090 --name="hello world"'));
  assert.ok(!gradle.args.some(arg => arg.startsWith('-Pspring-boot.run')));
  assert.throws(() => commandFor({...base, tool: 'gradle', settingsRoot: '.', modulePath: ':app'}), /JVM 参数/);
});
