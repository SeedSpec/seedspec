import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { syncModules, validatePackage } from "../src/index.js";

async function write(root, relative, content) {
  await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  await writeFile(path.join(root, relative), content);
}

function module(name, description) {
  return description === undefined
    ? `# ${name}\n`
    : `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n\n## Outcome\n\nDone.\n\n## Recovery\n\nRetry.\n`;
}

const header = `---
id: grouped
name: Grouped
version: "1.0.0"
target_protocol: "0.6"
`;

async function groupedPackage(modules = "") {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-modules-sync-"));
  await write(root, "SPEC.md", `${header}${modules}---
# Grouped

Body.
`);
  await write(root, "context-modules/behaviors/retry/BEHAVIOR.md", module("retry", "Retry transient failures twice."));
  await write(root, "context-modules/frontend/dialog/SKILL.md", module("dialog", "Build the confirm dialog."));
  return root;
}

test("sync proposes grouped modules, writes them in place, and is idempotent", async () => {
  const root = await groupedPackage(`# Modules the owner declared by hand.
context_modules:
  - id: dialog
    type: skill
    description: Build the confirm dialog.   # kept
    path: context-modules/frontend/dialog/SKILL.md
`);
  const specPath = path.join(root, "SPEC.md");
  const original = await readFile(specPath, "utf8");

  const dry = await syncModules(root);
  assert.equal(dry.status, "proposed");
  assert.deepEqual(dry.added.map(({ id, type, path: modulePath }) => [id, type, modulePath]), [
    ["retry", "behavior", "context-modules/behaviors/retry/BEHAVIOR.md"]
  ]);
  assert.match(dry.diff, /^\+ {2}- id: retry$/mu);
  assert.equal(await readFile(specPath, "utf8"), original);

  const written = await syncModules(root, { write: true });
  assert.equal(written.status, "written");
  const updated = await readFile(specPath, "utf8");
  assert.equal(updated, original.replace("---\n# Grouped", `  - id: retry
    type: behavior
    description: Retry transient failures twice.
    path: context-modules/behaviors/retry/BEHAVIOR.md
---
# Grouped`));
  const record = await validatePackage(root);
  assert.deepEqual(record.manifest.context_modules.map(({ id }) => id), ["dialog", "retry"]);

  const again = await syncModules(root, { write: true });
  assert.equal(again.status, "in-sync");
  assert.equal(again.diff, null);
  assert.equal(await readFile(specPath, "utf8"), updated);
});

test("sync reports stale entries and type mismatches and leaves them as written", async () => {
  const root = await groupedPackage(`context_modules:
  - id: dialog
    type: behavior
    description: Declared as a behavior on purpose.
    path: context-modules/frontend/dialog/SKILL.md
  - id: removed
    type: skill
    description: Its directory was deleted.
    path: context-modules/removed/SKILL.md
`);
  const specPath = path.join(root, "SPEC.md");
  const report = await syncModules(root, { write: true });
  assert.deepEqual(report.stale, [{ id: "removed", path: "context-modules/removed/SKILL.md" }]);
  assert.deepEqual(report.type_hints, [{
    id: "dialog",
    path: "context-modules/frontend/dialog/SKILL.md",
    declared: "behavior",
    suggested: "skill"
  }]);
  assert.equal(report.validation.before.valid, false);
  const updated = await readFile(specPath, "utf8");
  assert.match(updated, /id: removed\n {4}type: skill/u);
  assert.match(updated, /id: dialog\n {4}type: behavior/u);
  assert.match(updated, /- id: retry\n/u);
});

test("sync refuses TODO descriptions without allowTodo and writes nothing", async () => {
  const root = await groupedPackage();
  await write(root, "context-modules/notes/REFERENCE.md", module("notes"));
  const specPath = path.join(root, "SPEC.md");
  const original = await readFile(specPath, "utf8");
  const dry = await syncModules(root);
  assert.deepEqual(dry.todos, ["notes"]);
  await assert.rejects(syncModules(root, { write: true }), { code: "SYNC_TODO_DESCRIPTION" });
  assert.equal(await readFile(specPath, "utf8"), original);
  await syncModules(root, { write: true, allowTodo: true });
  const record = await validatePackage(root);
  assert.equal(record.manifest.context_modules.find(({ id }) => id === "notes").description, "TODO: describe notes");
});

test("sync skips names that are not types in the family, files inside modules, and colliding ids", async () => {
  const root = await groupedPackage();
  await write(root, "context-modules/brand/ASSETS.md", "# Assets\n");
  await write(root, "context-modules/frontend/dialog/REFERENCE.md", "# Dialog reference\n");
  await write(root, "context-modules/behaviors/retry/examples/EVAL.md", "# Nested\n");
  await write(root, "context-modules/a/shared/POLICY.md", module("shared", "A."));
  await write(root, "context-modules/b/shared/POLICY.md", module("shared", "B."));
  await write(root, "context-modules/POLICY.md", module("top", "Top."));
  const report = await syncModules(root);
  assert.deepEqual(report.added.map(({ id }) => id).sort(), ["dialog", "retry"]);
  const codes = Object.fromEntries(report.skipped.map(({ path: file, code }) => [file, code]));
  assert.deepEqual(codes, {
    "context-modules/POLICY.md": "NO_MODULE_DIRECTORY",
    "context-modules/a/shared/POLICY.md": "ID_COLLISION",
    "context-modules/b/shared/POLICY.md": "ID_COLLISION",
    "context-modules/behaviors/retry/examples/EVAL.md": "INSIDE_MODULE",
    "context-modules/brand/ASSETS.md": "NOT_A_TYPE",
    "context-modules/frontend/dialog/REFERENCE.md": "INSIDE_MODULE"
  });
  assert.match(report.skipped.find(({ code }) => code === "NOT_A_TYPE").reason, /not a type in 0\.6/u);
});

test("sync keeps the 0.5 family's types for a 0.5 package", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-modules-sync-"));
  await write(root, "SPEC.md", `---\nid: old\nname: Old\nversion: "1.0.0"\ntarget_protocol: "0.5"\n---\n# Old\n`);
  await write(root, "context-modules/brand/DESIGN.md", module("brand", "Brand."));
  const report = await syncModules(root);
  assert.deepEqual(report.added, []);
  assert.match(report.skipped[0].reason, /not a type in 0\.5/u);
});

test("sync edits the list where it lives and matches its indentation", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-modules-sync-"));
  await write(root, "SPEC.md", "---\nname: Base\n---\n# Base\n");
  const base = `id: base
version: "1.0.0"
context_modules:
- id: first
  type: reference
  description: "First: quoted."
  path: context-modules/first/REFERENCE.md
kind: workflow
`;
  await write(root, "seedspec.yaml", base);
  await write(root, "context-modules/first/REFERENCE.md", "# First\n");
  await write(root, "context-modules/second/REFERENCE.md", module("second", "Second module."));
  const report = await syncModules(root, { write: true });
  assert.equal(report.manifest.source, "seedspec.yaml");
  assert.equal(await readFile(path.join(root, "seedspec.yaml"), "utf8"), base.replace("kind: workflow", `- id: second
  type: reference
  description: Second module.
  path: context-modules/second/REFERENCE.md
kind: workflow`));
  await validatePackage(root);
});

test("sync refuses a non-empty flow list and a single-file package", async () => {
  const root = await groupedPackage('context_modules: [{ id: dialog, type: skill, description: D, path: context-modules/frontend/dialog/SKILL.md }]\n');
  await assert.rejects(syncModules(root, { write: true }), { code: "SYNC_UNSUPPORTED_SOURCE" });
  await assert.rejects(syncModules(path.join(root, "SPEC.md")), { code: "INVALID_ARGUMENTS" });
});

test("sync keeps CRLF line endings and adds the key when the manifest has none", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-modules-sync-"));
  const source = "---\r\nid: crlf\r\nname: CRLF\r\nversion: \"1.0.0\"\r\n---\r\n# CRLF\r\n";
  await write(root, "SPEC.md", source);
  await write(root, "context-modules/retry/BEHAVIOR.md", module("retry", "Retry once."));
  await syncModules(root, { write: true });
  assert.equal(await readFile(path.join(root, "SPEC.md"), "utf8"), source.replace(
    "---\r\n# CRLF",
    "context_modules:\r\n  - id: retry\r\n    type: behavior\r\n    description: Retry once.\r\n    path: context-modules/retry/BEHAVIOR.md\r\n---\r\n# CRLF"
  ));
  await validatePackage(root);
});

test("sync uses the 0.7 canonical names, singular or plural, for a 0.7 package", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-modules-sync-"));
  await write(root, "SPEC.md", `---\nid: current\nname: Current\nversion: "1.0.0"\ntarget_protocol: "0.7"\n---\n# Current\n`);
  await write(root, "context-modules/brand/ASSETS.md", module("brand", "Brand assets."));
  await write(root, "context-modules/libraries/DEPENDENCIES.md", module("libraries", "Libraries."));
  await write(root, "context-modules/rules/POLICIES.md", module("rules", "Rules."));
  await write(root, "context-modules/notes/COMPONENT.md", module("notes", "Not a canonical name."));
  const report = await syncModules(root);
  assert.deepEqual(
    report.added.map(({ id, type }) => [id, type]).sort(),
    [["brand", "asset"], ["libraries", "dependency"], ["rules", "policy"]]
  );
  assert.deepEqual(report.skipped, []);
});

