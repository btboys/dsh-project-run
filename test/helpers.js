'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function tempDir(prefix = 'dsh-project-run-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function writeFiles(root, files) {
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), {recursive: true});
    await fs.writeFile(target, content);
  }
}

const JAVA_APP = (pkg, name) => `package ${pkg};

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class ${name} {
    public static void main(String[] args) {
        SpringApplication.run(${name}.class, args);
    }
}
`;

const KOTLIN_APP = (pkg, name) => `package ${pkg}

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication

@SpringBootApplication
class DemoApplication

fun main(args: Array<String>) {
    runApplication<DemoApplication>(*args)
}
`;

const POM = `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>com.example</groupId>
  <artifactId>demo</artifactId>
  <version>1.0.0</version>
  <build><plugins><plugin>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-maven-plugin</artifactId>
  </plugin></plugins></build>
</project>
`;

module.exports = {tempDir, writeFiles, JAVA_APP, KOTLIN_APP, POM};
