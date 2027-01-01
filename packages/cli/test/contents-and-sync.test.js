import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import test from "node:test";

const execute = promisify(execFile);
const cli = new URL("../bin/seedspec.js", import.meta.url).pathname;

function seedspec(...args) {
  return execute(process.execPath, [cli, ...args]);
}

async function write(root, relative, content) {
  await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  await writeFile(path.join(root, relative), content);
}

const elf = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01]), Buffer.alloc(57)]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)]);
const zip = Buffer.concat([Buffer.from("PK\u0003\u0004", "latin1"), Buffer.alloc(26)]);

async function contentPackage() {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-contents-"));
  await write(root, "SPEC.md", `---
id: contents
name: Contents
version: "1.0.0"
context_modules:
  - id: brand
    type: reference
    description: Brand references.
    path: context-modules/brand/REFERENCE.md
---
# Contents
`);
  await write(root, "context-modules/brand/REFERENCE.md", "# Brand\n");
  await write(root, "context-modules/brand/logo.png", png);
  await write(root, "bin/tool", elf);
  await write(root, "tools/run.sh", "#!/bin/sh\necho hi\n");
  await write(root, "data/bundle.zip", zip);
  return root;
}

test("validate warns about binary contents and --verbose lists each file", async () => {
  const root = await contentPackage();
  const { stdout } = await seedspec("validate", root);
  assert.match(stdout, /^Valid SeedSpec package: contents@1\.0\.0$/mu);
  assert.match(stdout, /^Contains binary files: 3\nContains executables: 1\nContains archives \(contents not inspected\): 1\nScripts \(text with #!, not executables\): 1\n$/mu);
  assert.doesNotMatch(stdout, /bin\/tool/u);
  const verbose = await seedspec("validate", root, "--verbose");
  assert.match(verbose.stdout, /^ {2}bin\/tool {2}64 bytes {2}executable \(ELF\) {2}package root \/ unreferenced$/mu);
  assert.match(verbose.stdout, /^ {2}context-modules\/brand\/logo\.png {2}16 bytes {2}PNG image {2}module brand \(context-modules\/brand\)$/mu);
  assert.match(verbose.stdout, /^ {2}data\/bundle\.zip {2}30 bytes {2}archive \(zip\), contents not inspected {2}package root \/ unreferenced$/mu);
  assert.match(verbose.stdout, /^Scripts:\n {2}tools\/run\.sh {2}\d+ bytes {2}script \(#!\/bin\/sh\)/mu);
});

test("a clean package's validate output is unchanged", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-clean-"));
  await write(root, "SPEC.md", "---\nid: clean\nname: Clean\nversion: \"1.0.0\"\n---\n# Clean\n");
  const { stdout } = await seedspec("validate", root, "--verbose");
  assert.equal(stdout.split("\n").filter(Boolean).length, 4);
  assert.doesNotMatch(stdout, /Contains|Scripts/u);
});

test("inspect --json always lists every flagged file; check keeps its status", async () => {
  const root = await contentPackage();
  const inspection = JSON.parse((await seedspec("inspect", root, "--json")).stdout);
  assert.deepEqual(inspection.contents.files.map(({ path: file, kind }) => [file, kind]), [
    ["bin/tool", "elf"],
    ["context-modules/brand/logo.png", "png"],
    ["data/bundle.zip", "zip"],
    ["tools/run.sh", "script"]
  ]);
  const check = JSON.parse((await seedspec("check", root, "--json")).stdout);
  assert.equal(check.status, "review");
  assert.equal(check.contents.executables, 1);
  const text = (await seedspec("check", root, "--verbose")).stdout;
  assert.match(text, /^Contains executables: 1$/mu);
  assert.match(text, /^ {2}bin\/tool {2}64 bytes/mu);
});

async function groupedPackage() {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-sync-"));
  await write(root, "SPEC.md", `---
id: grouped
name: Grouped
version: "1.0.0"
target_protocol: "0.6"
context_modules:
  - id: dialog
    type: behavior
    description: Declared as a behavior on purpose.
    path: context-modules/frontend/dialog/SKILL.md
  - id: removed
    type: skill
    description: Its directory was deleted.
    path: context-modules/removed/SKILL.md
---
# Grouped
`);
  await write(root, "context-modules/frontend/dialog/SKILL.md", "---\nname: dialog\ndescription: Dialog.\n---\n# Dialog\n");
  await write(root, "context-modules/behaviors/retry/BEHAVIOR.md", "---\nname: retry\ndescription: Retry transient failures twice.\n---\n# Retry\n");
  await write(root, "context-modules/brand/ASSETS.md", "# Brand assets\n");
  return root;
}

test("modules sync prints a diff, writes with --write, and is idempotent", async () => {
  const root = await groupedPackage();
  const specPath = path.join(root, "SPEC.md");
  const original = await readFile(specPath, "utf8");
  const dry = await seedspec("modules", "sync", root);
  assert.match(dry.stdout, /^--- SPEC\.md\n\+\+\+ SPEC\.md\n@@ /mu);
  assert.match(dry.stdout, /^\+ {2}- id: retry\n\+ {4}type: behavior\n\+ {4}description: Retry transient failures twice\.\n\+ {4}path: context-modules\/behaviors\/retry\/BEHAVIOR\.md$/mu);
  assert.match(dry.stdout, /^Would add 1 module\(s\) to grouped@1\.0\.0; 2 declared entries unchanged$/mu);
  assert.match(dry.stdout, /^Skipped: context-modules\/brand\/ASSETS\.md: ASSETS\.md suggests asset, which is not a type in 0\.6$/mu);
  assert.match(dry.stdout, /^Stale: removed: context-modules\/removed\/SKILL\.md does not exist; left as is$/mu);
  assert.match(dry.stdout, /^Warning: dialog declares type behavior; file name SKILL\.md suggests skill \(names are hints; left as is\)$/mu);
  assert.match(dry.stdout, /^Dry run: nothing written; pass --write to apply$/mu);
  assert.equal(await readFile(specPath, "utf8"), original);

  const written = await seedspec("modules", "sync", root, "--write");
  assert.match(written.stdout, /^Wrote: /mu);
  const updated = await readFile(specPath, "utf8");
  assert.ok(updated.startsWith(original.slice(0, original.indexOf("---\n# Grouped"))));
  const again = JSON.parse((await seedspec("modules", "sync", root, "--write", "--json")).stdout);
  assert.equal(again.status, "in-sync");
  assert.equal(await readFile(specPath, "utf8"), updated);
});

test("modules sync --write refuses TODO descriptions unless --allow-todo", async () => {
  const root = await groupedPackage();
  await write(root, "context-modules/notes/REFERENCE.md", "# Notes\n");
  await assert.rejects(seedspec("modules", "sync", root, "--write"), /SYNC_TODO_DESCRIPTION/u);
  await seedspec("modules", "sync", root, "--write", "--allow-todo");
  assert.match(await readFile(path.join(root, "SPEC.md"), "utf8"), /description: "TODO: describe notes"/u);
});

test("init points at modules sync when context-modules/ has entrypoints", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-init-sync-"));
  await write(root, "context-modules/retry/BEHAVIOR.md", "---\nname: retry\ndescription: Retry.\n---\n# Retry\n");
  const { stdout } = await seedspec("init", root, "--id", "started");
  assert.match(stdout, /Found 1 module entrypoint\(s\) under context-modules\/; run seedspec module sync/u);
});
