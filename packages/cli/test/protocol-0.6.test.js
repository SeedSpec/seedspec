import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import test from "node:test";

const execute = promisify(execFile);
const cli = new URL("../bin/seedspec.js", import.meta.url);

function executeWithStdin(args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli.pathname, ...args], {
      stdio: ["pipe", "pipe", "pipe"]
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      const result = {
        code: code ?? 1,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8")
      };
      if (result.code !== 0) {
        const error = new Error(result.stderr || `CLI exited with code ${result.code}`);
        Object.assign(error, result);
        reject(error);
      } else {
        resolve(result);
      }
    });
    child.stdin.end(input, "utf8");
  });
}

async function writeSpec(root, body) {
  await writeFile(path.join(root, "SPEC.md"), body, "utf8");
  return root;
}

async function minimumPackage() {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-0.6-"));
  return writeSpec(root, `---
id: cli-example
name: CLI example
version: "1.0.0"
target_protocol: "0.6"
---
# CLI
`);
}

async function checkablePackage() {
  const root = await minimumPackage();
  await mkdir(path.join(root, "context-modules/evaluation"), { recursive: true });
  await writeSpec(root, `---
id: cli-example
name: CLI example
kind: application
version: "1.0.0"
target_protocol: "0.6"
success:
  criteria:
    - id: done
      description: The work is done.
context_modules:
  - id: evaluation
    type: evaluation
    description: Evaluate completion.
    path: context-modules/evaluation/EVAL.md
    applies_to:
      success_criteria: [done]
---
# CLI [success:done]
`);
  await writeFile(path.join(root, "context-modules/evaluation/EVAL.md"), "# Eval\n", "utf8");
  return root;
}

test("validate and inspect use Protocol 0.6 identity", async () => {
  const root = await minimumPackage();
  const validation = await execute(process.execPath, [cli.pathname, "validate", root]);
  assert.match(validation.stdout, /cli-example@1\.0\.0/u);
  assert.match(validation.stdout, /Name: CLI example/u);
  assert.doesNotMatch(validation.stdout, /Kind:/u);
  assert.match(validation.stdout, /Protocol: 0\.6/u);

  const inspection = await execute(process.execPath, [cli.pathname, "inspect", root, "--json"]);
  const parsed = JSON.parse(inspection.stdout);
  assert.equal(parsed.protocol, "0.6");
  assert.equal(parsed.id, "cli-example");
  assert.equal(parsed.name, "CLI example");
});

test("digest prints the package content digest", async () => {
  const root = await minimumPackage();
  const validation = await execute(process.execPath, [cli.pathname, "validate", root]);
  const digest = await execute(process.execPath, [cli.pathname, "digest", root]);
  const printed = digest.stdout.trim();
  assert.match(printed, /^sha256:[0-9a-f]{64}$/u);
  assert.match(validation.stdout, new RegExp(`Digest: ${printed}`, "u"));
});

test("conformance runs the bundled suite", async () => {
  const result = await execute(process.execPath, [cli.pathname, "conformance", "--json"]);
  const report = JSON.parse(result.stdout);
  assert.equal(report.status, "conformant");
  assert.ok(report.totals.total > 0);
});

test("flatten writes a portable SPEC.md", async () => {
  const root = await minimumPackage();
  const outputRoot = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-flat-"));
  const output = path.join(outputRoot, "SPEC.md");
  await execute(process.execPath, [cli.pathname, "flatten", root, "--output", output]);
  const validation = await execute(process.execPath, [cli.pathname, "validate", output]);
  assert.match(validation.stdout, /Valid SeedSpec package/u);
});

test("check reports enforceable coverage", async () => {
  const root = await checkablePackage();
  const checked = await execute(process.execPath, [cli.pathname, "check", root, "--json"]);
  const report = JSON.parse(checked.stdout);
  assert.equal(report.status, "pass");
  assert.equal(report.coverage.criteria[0].enforceable, true);
});

test("strict coverage can pass without verifying an implementation", async () => {
  const root = await checkablePackage();
  const args = [cli.pathname, "check", root, "--strict"];
  const human = await execute(process.execPath, args);
  assert.match(human.stdout, /^Package coverage: PASS /u);
  assert.match(human.stdout, /^Implementation not verified: no evidence supplied\.$/mu);
  const report = JSON.parse((await execute(process.execPath, [...args, "--json"])).stdout);
  assert.equal(report.status, "pass");
  assert.equal(report.verification, null);
});

test("check labels evidence separately from coverage-only results", async () => {
  const root = await checkablePackage();
  const dir = await mkdtemp(path.join(os.tmpdir(), "seedspec-evidence-"));
  const file = path.join(dir, "evidence.json");
  const args = [cli.pathname, "check", root];
  const report = JSON.parse((await execute(process.execPath, [...args, "--json"])).stdout);
  await writeFile(file, JSON.stringify({
    package_digest: report.package.digest,
    runner: { kind: "tool", id: "fixture" },
    checks: [{ id: "done", passed: true }]
  }));
  const human = await execute(process.execPath, [...args, "--evidence", file]);
  assert.match(human.stdout, /^Package coverage and evidence: PASS /u);
  assert.match(human.stdout, /Verified criteria: 1\/1/u);
  assert.doesNotMatch(human.stdout, /no evidence supplied/u);
});

test("coverage warnings and strict failures are not implementation verdicts", async () => {
  const root = await minimumPackage();
  const args = [cli.pathname, "check", root];
  const review = await execute(process.execPath, args);
  assert.match(review.stdout, /^Package coverage: REVIEW /u);
  await assert.rejects(execute(process.execPath, [...args, "--strict"]), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /^Package coverage: FAIL /u);
    assert.match(error.stdout, /Implementation not verified/u);
    return true;
  });
});

test("lock and get pin a package digest", async () => {
  const root = await minimumPackage();
  const lockDir = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-lock-"));
  const lockFile = path.join(lockDir, "seedspec.lock.json");
  await execute(process.execPath, [cli.pathname, "lock", root, "--output", lockFile]);
  const verified = await execute(process.execPath, [cli.pathname, "verify-lock", lockFile, "--json"]);
  assert.equal(JSON.parse(verified.stdout).status, "pass");
  const lock = JSON.parse(await readFile(lockFile, "utf8"));
  const output = path.join(lockDir, "fetched");
  const fetched = await execute(process.execPath, [
    cli.pathname,
    "get",
    root,
    "--digest",
    lock.packages[0].digest,
    "--output",
    output
  ]);
  assert.match(fetched.stdout, /Fetched cli-example@1\.0\.0/u);
});

test("init, skill, and project are runtime tooling", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-init-"));
  const initialized = await execute(process.execPath, [
    cli.pathname,
    "init",
    root,
    "--id",
    "started",
    "--name",
    "Started"
  ]);
  assert.match(initialized.stdout, /Initialized started/u);
  const spec = await readFile(path.join(root, "SPEC.md"), "utf8");
  assert.doesNotMatch(spec, /^kind:/mu);

  const skill = await execute(process.execPath, [cli.pathname, "skill"]);
  assert.match(skill.stdout, /^---\nname: seedspec\n/u);
  assert.match(skill.stdout, /Your own judgment is never check\s+evidence/u);

  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-project-"));
  const projectFile = path.join(workspaceRoot, ".seedspec", "project.yaml");
  const project = await execute(process.execPath, [
    cli.pathname,
    "project",
    root,
    "--file",
    projectFile,
    "--json"
  ]);
  const report = JSON.parse(project.stdout);
  assert.equal(report.status, "pass");
  assert.equal(report.file, projectFile);
  assert.match(await readFile(projectFile, "utf8"), /project_version: "0\.7"/u);
});

test("project validates structured object configuration set via CLI", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-obj-pkg-"));
  await writeSpec(root, `---
id: structured-cli
name: Structured CLI
version: "1.0.0"
target_protocol: "0.6"
configuration:
  variables:
    - id: release-window
      type: object
      description: Release window metadata.
      schema:
        type: object
        required: [label]
        properties:
          label:
            type: string
preview:
  description: Synthetic release preview.
  configuration:
    release-window:
      label: "v1.0.0"
---
# Structured CLI
`);
  const projDir = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-obj-proj-"));
  const projFile = path.join(projDir, ".seedspec", "project.yaml");
  const projOut = await execute(process.execPath, [
    cli.pathname,
    "project",
    root,
    "--file",
    projFile,
    "--set",
    'release-window={"label":"v1.1.0"}',
    "--json"
  ]);
  const projReport = JSON.parse(projOut.stdout);
  assert.equal(projReport.status, "pass");
  assert.deepEqual(projReport.project.configuration["release-window"], { label: "v1.1.0" });
});

test("validate, digest, inspect, flatten, and check accept single Markdown files and stdin", async () => {
  const specText = `---
id: example.changelog-notes
name: Changelog notes
version: "3.0.0"
target_protocol: "0.6"
metadata:
  license: MIT
  derived_from:
    id: example.release-notes
    version: "1.0.0"
    digest: sha256:7b485074e26baefca4a773eec285014384c221b1326f7927279f9c7f34d9c64b
configuration:
  variables:
    - id: release-window
      type: object
      description: Release window metadata.
      schema:
        type: object
        required: [label]
        properties:
          label:
            type: string
prerequisites:
  items:
    - id: git-repo
      domain: git
      access: read
      required: true
      description: Read commit history.
preview:
  description: Synthetic release preview.
  configuration:
    release-window:
      label: "v3.0.0"
success:
  criteria:
    - id: accurate-notes
      description: Notes reflect merged pull requests.
context_modules:
  - id: eval
    type: evaluation
    description: Inline evaluation.
    inline: |
      # Eval
      Check merged pull requests.
    applies_to:
      success_criteria: [accurate-notes]
---
# Changelog notes [success:accurate-notes]

Generate release notes for the configured release window.
`;

  // Single file in a dirty directory (has .DS_Store and unrelated file)
  const dirtyDir = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-file-"));
  await writeFile(path.join(dirtyDir, ".DS_Store"), "junk", "utf8");
  await writeFile(path.join(dirtyDir, "other.txt"), "unrelated", "utf8");
  const filePath = path.join(dirtyDir, "changelog.spec.md");
  await writeFile(filePath, specText, "utf8");

  // Clean directory with only SPEC.md
  const cleanDir = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-dir-"));
  await writeFile(path.join(cleanDir, "SPEC.md"), specText, "utf8");

  const dirDigest = (await execute(process.execPath, [cli.pathname, "digest", cleanDir])).stdout.trim();
  const fileDigest = (await execute(process.execPath, [cli.pathname, "digest", filePath])).stdout.trim();
  const stdinDigest = (await executeWithStdin(["digest", "-"], specText)).stdout.trim();

  assert.equal(fileDigest, dirDigest);
  assert.equal(stdinDigest, dirDigest);

  const fileValidate = await execute(process.execPath, [cli.pathname, "validate", filePath]);
  assert.match(fileValidate.stdout, /example\.changelog-notes@3\.0\.0/u);

  const stdinValidate = await executeWithStdin(["validate", "-"], specText);
  assert.match(stdinValidate.stdout, new RegExp(`Digest: ${dirDigest}`, "u"));

  const stdinInspect = JSON.parse((await executeWithStdin(["inspect", "-", "--json"], specText)).stdout);
  assert.equal(stdinInspect.id, "example.changelog-notes");
  assert.equal(stdinInspect.prerequisites.items[0].id, "git-repo");
  assert.equal(stdinInspect.preview.configuration["release-window"].label, "v3.0.0");
  assert.equal(stdinInspect.metadata.derived_from.id, "example.release-notes");

  const stdinCheck = JSON.parse((await executeWithStdin(["check", "-", "--json"], specText)).stdout);
  assert.equal(stdinCheck.status, "pass");
  assert.equal(stdinCheck.coverage.prerequisites.length, 1);

  const stdinFlatten = await executeWithStdin(["flatten", "-"], specText);
  assert.match(stdinFlatten.stdout, new RegExp(`Generated from ${dirDigest}`, "u"));

  // Commands requiring a filesystem path reject stdin
  await assert.rejects(
    executeWithStdin(["lock", "-"], specText),
    (error) => /INVALID_ARGUMENTS/u.test(error.stderr)
  );

  // Project validates structured object configuration set via CLI on a single-file spec
  const projDir = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-obj-proj-"));
  const projFile = path.join(projDir, ".seedspec", "project.yaml");
  const projOut = await execute(process.execPath, [
    cli.pathname,
    "project",
    filePath,
    "--file",
    projFile,
    "--set",
    'release-window={"label":"v3.1.0"}',
    "--json"
  ]);
  const projReport = JSON.parse(projOut.stdout);
  assert.equal(projReport.status, "pass");
  assert.deepEqual(projReport.project.configuration["release-window"], { label: "v3.1.0" });
});

test("flatten --inline builds a single-file portable bundle from a multi-file package", async () => {
  const root = await checkablePackage();
  const outDir = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-inline-"));
  const output = path.join(outDir, "portable.md");
  await execute(process.execPath, [cli.pathname, "flatten", root, "--inline", "--output", output]);

  const validated = await execute(process.execPath, [cli.pathname, "validate", output]);
  assert.match(validated.stdout, /Valid SeedSpec package: cli-example@1\.0\.0/u);

  const inspected = JSON.parse(
    (await execute(process.execPath, [cli.pathname, "inspect", output, "--json"])).stdout
  );
  assert.equal(inspected.context_modules[0].path, undefined);
  assert.match(inspected.context_modules[0].inline, /# Eval/u);
});

test("commands outside the structural surface are unknown", async () => {
  await assert.rejects(
    execute(process.execPath, [cli.pathname, "resolve", "."]),
    (error) => {
      assert.match(error.stderr, /UNKNOWN_COMMAND/u);
      return true;
    }
  );
});
