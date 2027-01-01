import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkPackage,
  classifyContent,
  computePackageDigest,
  formatContents,
  inspectPackage,
  scanPackageContents,
  validatePackage
} from "../src/index.js";

function bytes(...parts) {
  return Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part))));
}

function padded(head, length = 64) {
  const buffer = Buffer.alloc(Math.max(length, head.length));
  head.copy(buffer);
  return buffer;
}

// A PE file: MZ, e_lfanew at 0x3c pointing at "PE\0\0".
function peFile() {
  const buffer = Buffer.alloc(0x100);
  buffer.write("MZ", 0, "latin1");
  buffer.writeUInt32LE(0x80, 0x3c);
  buffer.write("PE\0\0", 0x80, "latin1");
  return buffer;
}

function tarFile() {
  const buffer = Buffer.alloc(1024);
  buffer.write("notes.txt", 0, "latin1");
  buffer.write("ustar\u000000", 257, "latin1");
  return buffer;
}

const samples = {
  elf: padded(bytes([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00])),
  "mach-o 64 LE": padded(bytes([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x00, 0x00, 0x01])),
  "mach-o 32 BE": padded(bytes([0xfe, 0xed, 0xfa, 0xce, 0x00, 0x00, 0x00, 0x07])),
  "mach-o universal": padded(bytes([0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 0x02])),
  "java class": padded(bytes([0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 0x41])),
  pe: peFile(),
  mz: padded(bytes("MZ", [0x90, 0x00, 0x03, 0x00])),
  wasm: padded(bytes([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])),
  zip: padded(bytes("PK", [0x03, 0x04, 0x14, 0x00, 0x00, 0x00])),
  tar: tarFile(),
  gzip: padded(bytes([0x1f, 0x8b, 0x08, 0x00])),
  "7z": padded(bytes([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04])),
  xz: padded(bytes([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])),
  zstd: padded(bytes([0x28, 0xb5, 0x2f, 0xfd, 0x00])),
  png: padded(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])),
  "latin-1 text": bytes("caf", [0xe9], "\n"),
  script: Buffer.from("#!/usr/bin/env node\nconsole.log('hi');\n"),
  text: Buffer.from("# Notes\n\nPlain UTF-8 text, caf\u00e9.\n"),
  "text starting with MZ": Buffer.from("MZ is a text line here.\n"),
  "text starting with PK": Buffer.from("PK notes\n")
};

test("file contents are classified by their bytes", () => {
  const expected = {
    elf: ["executable", "elf"],
    "mach-o 64 LE": ["executable", "mach-o"],
    "mach-o 32 BE": ["executable", "mach-o"],
    "mach-o universal": ["executable", "mach-o-universal"],
    "java class": ["executable", "java-class"],
    pe: ["executable", "pe"],
    mz: ["executable", "mz"],
    wasm: ["executable", "wasm"],
    zip: ["archive", "zip"],
    tar: ["archive", "tar"],
    gzip: ["archive", "gzip"],
    "7z": ["archive", "7z"],
    xz: ["archive", "xz"],
    zstd: ["archive", "zstd"],
    png: ["binary", "png"],
    "latin-1 text": ["binary", "unknown"],
    script: ["script", "script"],
    text: ["text", "text"],
    "text starting with MZ": ["text", "text"],
    "text starting with PK": ["text", "text"]
  };
  for (const [name, content] of Object.entries(samples)) {
    const result = classifyContent(content);
    assert.deepEqual([result.class, result.kind], expected[name], name);
  }
  assert.equal(classifyContent(samples.script).interpreter, "/usr/bin/env node");
});

async function write(root, relative, content) {
  await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  await writeFile(path.join(root, relative), content);
}

function spec(id, extra = "") {
  return `---
id: ${id}
name: ${id}
version: "1.0.0"
target_protocol: "0.6"
${extra}---
# ${id}
`;
}

async function packageWithContents() {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-contents-"));
  const child = path.join(root, "bundled-packages/tools");
  await write(child, "SPEC.md", spec("tools"));
  await write(child, "bin/helper.wasm", samples.wasm);
  const childDigest = await computePackageDigest(child);
  await write(root, "SPEC.md", spec("root", `context_modules:
  - id: brand
    type: reference
    description: Brand references.
    path: context-modules/brand/REFERENCE.md
bundled_packages:
  - id: tools
    version: "1.0.0"
    digest: ${childDigest}
    path: bundled-packages/tools/SPEC.md
`));
  await write(root, "context-modules/brand/REFERENCE.md", "# Brand\n");
  await write(root, "context-modules/brand/logo.png", samples.png);
  await write(root, "bin/tool", samples.elf);
  await write(root, "scripts/run.sh", "#!/bin/sh\necho run\n");
  await write(root, "data/bundle.zip", samples.zip);
  return root;
}

test("validation is unchanged by binary, executable, and archive contents", async () => {
  const root = await packageWithContents();
  const record = await validatePackage(root);
  const contents = await scanPackageContents(record);
  assert.equal(contents.binary_files, 4);
  assert.equal(contents.executables, 2);
  assert.equal(contents.archives, 1);
  assert.equal(contents.scripts, 1);
  const byPath = Object.fromEntries(contents.files.map((entry) => [entry.path, entry]));
  assert.deepEqual(Object.keys(byPath).sort(), [
    "bin/tool",
    "bundled-packages/tools/bin/helper.wasm",
    "context-modules/brand/logo.png",
    "data/bundle.zip",
    "scripts/run.sh"
  ]);
  assert.equal(byPath["bin/tool"].location.label, "package root / unreferenced");
  assert.equal(byPath["context-modules/brand/logo.png"].location.module, "brand");
  assert.equal(byPath["context-modules/brand/logo.png"].location.label, "module brand (context-modules/brand)");
  assert.equal(byPath["bundled-packages/tools/bin/helper.wasm"].location.package, "tools");
  assert.equal(
    byPath["bundled-packages/tools/bin/helper.wasm"].location.label,
    "bundled package tools (bundled-packages/tools) / unreferenced"
  );
  assert.equal(byPath["data/bundle.zip"].description, "archive (zip), contents not inspected");
  assert.equal(byPath["scripts/run.sh"].binary, false);
  assert.equal(byPath["context-modules/brand/logo.png"].size, samples.png.length);
});

test("inspect always carries the full list; check reports contents without changing its status", async () => {
  const root = await packageWithContents();
  const inspection = await inspectPackage(root);
  assert.equal(inspection.contents.files.length, 5);
  assert.deepEqual(inspection.contents.warnings.map(({ code, count }) => [code, count]), [
    ["CONTAINS_BINARY_FILES", 4],
    ["CONTAINS_EXECUTABLES", 2],
    ["CONTAINS_ARCHIVES", 1]
  ]);
  const report = await checkPackage(root);
  assert.equal(report.contents.executables, 2);
  assert.equal(report.issues.some(({ code }) => code.startsWith("CONTAINS_")), false);
  const clean = await mkdtemp(path.join(os.tmpdir(), "seedspec-contents-clean-"));
  await write(clean, "SPEC.md", spec("root"));
  const cleanReport = await checkPackage(clean);
  assert.equal(report.status, cleanReport.status);
});

test("a clean package prints no content lines; --verbose lists each file once", async () => {
  const clean = await mkdtemp(path.join(os.tmpdir(), "seedspec-contents-clean-"));
  await write(clean, "SPEC.md", spec("clean"));
  await write(clean, "notes/readme.md", samples.text);
  const cleanContents = await scanPackageContents(await validatePackage(clean));
  assert.deepEqual(formatContents(cleanContents, { verbose: true }), []);

  const contents = await scanPackageContents(await validatePackage(await packageWithContents()));
  assert.deepEqual(formatContents(contents), [
    "Contains binary files: 4",
    "Contains executables: 2",
    "Contains archives (contents not inspected): 1",
    "Scripts (text with #!, not executables): 1"
  ]);
  const verbose = formatContents(contents, { verbose: true });
  assert.ok(verbose.includes("Binary files:"));
  assert.ok(verbose.includes("  bin/tool  64 bytes  executable (ELF)  package root / unreferenced"));
  assert.ok(verbose.includes("Scripts:"));
  assert.equal(verbose.filter((line) => line.includes("bin/tool")).length, 1);
});

test("single-file packages report on their own bytes", async () => {
  const inspection = await inspectPackage({ source: spec("single"), label: "<stdin>" });
  assert.equal(inspection.contents.binary_files, 0);
  assert.deepEqual(inspection.contents.files, []);
});
