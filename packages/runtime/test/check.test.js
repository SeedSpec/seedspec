import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkPackage,
  createLock,
  formatCheck,
  getPackage,
  startPreviewServer,
  verifyLock
} from "../src/index.js";

async function workspace() {
  return mkdtemp(path.join(os.tmpdir(), "seedspec-check-"));
}

async function put(root, relativePath, content) {
  const target = path.join(root, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
  return target;
}

async function anchoredPackage(root, extras = "") {
  await put(root, "SPEC.md", `---
id: report
name: Report
kind: application
version: "1.0.0"
success:
  criteria:
    - id: delivered
      description: The report is delivered.
    - id: unenforceable
      description: A claim with no evaluator.
capabilities:
  items:
    - id: summary
      name: Summary
      description: Produces the report.
      success_criteria: [delivered]
context_modules:
  - id: delivery-evaluation
    type: evaluation
    description: Evaluates delivery.
    path: context-modules/delivery-evaluation/EVAL.md
    applies_to:
      stages: [verification]
      success_criteria: [delivered]
${extras}---
# Delivery [success:delivered]

Send the report.
`);
  await put(root, "context-modules/delivery-evaluation/EVAL.md", "# Observe delivery.\n");
}

test("check reports anchored enforceable criteria and authoring gaps", async () => {
  const root = await workspace();
  await anchoredPackage(root);
  const report = await checkPackage(root);
  assert.equal(report.status, "review");
  assert.deepEqual(report.coverage.unanchored_criteria, ["unenforceable"]);
  assert.deepEqual(report.coverage.unenforceable_criteria, ["unenforceable"]);
  assert.equal(report.coverage.criteria.find(({ id }) => id === "delivered").enforceable, true);
  assert.ok(report.survey.some(({ id }) => id === "evaluation-coverage"));
});

test("strict check fails unenforceable and unanchored criteria", async () => {
  const root = await workspace();
  await anchoredPackage(root);
  const report = await checkPackage(root, { strict: true });
  assert.equal(report.status, "fail");
  assert.ok(report.issues.some(({ code }) => code === "UNENFORCEABLE_CRITERION"));
});

test("trusted evaluator evidence can pass a check", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: report
name: Report
kind: application
version: "1.0.0"
success:
  criteria:
    - id: delivered
      description: The report is delivered.
context_modules:
  - id: delivery-evaluation
    type: evaluation
    description: Evaluates delivery.
    path: context-modules/delivery-evaluation/EVAL.md
    applies_to:
      success_criteria: [delivered]
---
# Delivery [success:delivered]
`);
  await put(root, "context-modules/delivery-evaluation/EVAL.md", "# Observe delivery.\n");
  const coverage = await checkPackage(root);
  const passed = await checkPackage(root, {
    evidence: {
      evidence_version: "0.6",
      package_id: "report",
      package_digest: coverage.package.digest,
      runner: { id: "hidden-eval", kind: "tool" },
      checks: [{ id: "delivered", passed: true }]
    }
  });
  assert.equal(passed.status, "pass");
  assert.equal(passed.verification.passed, 1);
});

test("supplied checks count for declared criteria without evaluation modules", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: report
name: Report
version: "1.0.0"
success:
  criteria:
    - id: delivered
      description: The report is delivered.
---
# Delivery [success:delivered]
`);
  const evidence = {
    runner: { kind: "tool", id: "fixture" },
    checks: [{ id: "delivered", passed: true }]
  };
  const passed = await checkPackage(root, { evidence });
  assert.equal(passed.status, "pass");
  assert.equal(passed.coverage.criteria[0].enforceable, false);
  assert.match(formatCheck(passed), /Verified criteria: 1\/1/u);
  assert.equal((await checkPackage(root, { evidence, strict: true })).status, "fail");

  evidence.checks.push({ id: "retry", criterion: "delivered", passed: false });
  const failed = await checkPackage(root, { evidence });
  assert.equal(failed.status, "fail");
  assert.ok(failed.issues.some(({ code }) => code === "FAILED_EVIDENCE"));
  assert.match(formatCheck(failed), /Verified criteria: 0\/1/u);

  evidence.checks = [{ id: "unrelated", passed: true }];
  const unrelated = await checkPackage(root, { evidence });
  assert.equal(unrelated.status, "review");
  assert.ok(unrelated.issues.some(({ code }) => code === "UNKNOWN_EVIDENCE_CRITERION"));
});

test("missing evidence is an error only for covered criteria", async () => {
  const root = await workspace();
  await anchoredPackage(root);
  const evidence = {
    runner: { kind: "tool", id: "fixture" },
    checks: [{ id: "delivered", passed: true }]
  };
  const partial = await checkPackage(root, { evidence });
  assert.equal(partial.status, "pass");
  assert.match(formatCheck(partial), /Verified criteria: 1\/1/u);
  assert.doesNotMatch(formatCheck(partial), /\[fail\] unenforceable/u);
  evidence.checks = [{ id: "unenforceable", passed: true }];
  const missing = await checkPackage(root, { evidence });
  assert.equal(missing.status, "fail");
  assert.ok(missing.issues.some(({ code }) => code === "MISSING_EVIDENCE"));
  assert.match(formatCheck(missing), /Verified criteria: 1\/2/u);
});

test("implementing-agent evidence cannot certify verification", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: report
name: Report
kind: application
version: "1.0.0"
success:
  criteria:
    - id: delivered
      description: The report is delivered.
context_modules:
  - id: delivery-evaluation
    type: evaluation
    description: Evaluates delivery.
    path: context-modules/delivery-evaluation/EVAL.md
    applies_to:
      success_criteria: [delivered]
---
# Delivery [success:delivered]
`);
  await put(root, "context-modules/delivery-evaluation/EVAL.md", "# Observe delivery.\n");
  const coverage = await checkPackage(root);
  const report = await checkPackage(root, {
    evidence: {
      package_digest: coverage.package.digest,
      runner: { id: "implementer", kind: "implementing-agent" },
      checks: [{ id: "delivered", passed: true }]
    }
  });
  assert.equal(report.status, "fail");
  assert.ok(report.issues.some(({ code }) => code === "UNTRUSTED_EVIDENCE_RUNNER"));
});

test("evaluate maps an external workspace evaluator onto criteria", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: report
name: Report
kind: application
version: "1.0.0"
success:
  criteria:
    - id: delivered
      description: The report is delivered.
context_modules:
  - id: delivery-evaluation
    type: evaluation
    description: Evaluates delivery.
    path: context-modules/delivery-evaluation/EVAL.md
    applies_to:
      success_criteria: [delivered]
---
# Delivery [success:delivered]
`);
  await put(root, "context-modules/delivery-evaluation/EVAL.md", "# Observe delivery.\n");
  const workspaceRoot = await workspace();
  const evaluator = await put(workspaceRoot, "evaluate.mjs", `process.stdout.write(JSON.stringify({
  checks: [{ id: "delivered", description: "Delivered", passed: true }]
}) + "\\n");
`);
  const report = await checkPackage(root, {
    evaluate: evaluator,
    workspace: workspaceRoot
  });
  assert.equal(report.status, "pass");
  assert.equal(report.verification.runner.kind, "tool");
});

test("preview serves the check report", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: report
name: Report
kind: application
version: "1.0.0"
---
# Report
`);
  const server = await startPreviewServer(root, { port: 0 });
  try {
    const response = await fetch(`${server.url}api/check`);
    const report = await response.json();
    assert.equal(report.package.id, "report");
    assert.equal(report.status, "review");
  } finally {
    await server.close();
  }
});

test("lockfile pins package digests and get copies only matching bytes", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: locked
name: Locked
kind: application
version: "1.0.0"
---
# Locked
`);
  const lock = await createLock([root]);
  assert.equal(lock.packages[0].id, "locked");
  const verified = await verifyLock(lock);
  assert.equal(verified.status, "pass");

  const output = path.join(await workspace(), "fetched");
  const fetched = await getPackage(root, {
    digest: lock.packages[0].digest,
    output
  });
  assert.equal(fetched.digest, lock.packages[0].digest);

  await assert.rejects(getPackage(root, {
    digest: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    output: path.join(await workspace(), "wrong")
  }), { code: "DIGEST_MISMATCH" });
});

test("check recognizes inline evaluation modules and declared prerequisites", async () => {
  const root = await workspace();
  const filePath = await put(root, "portable.spec.md", `---
id: portable-report
name: Portable report
version: "1.0.0"
prerequisites:
  items:
    - id: git-repo
      domain: git
      access: read
      required: true
      description: Read commit history for the release window.
    - id: issue-tracker
      domain: issue-tracker
      access: read
      required: false
      description: Enrich release notes with ticket titles.
      when_missing: Fall back to commit messages.
success:
  criteria:
    - id: delivered
      description: The release summary is generated.
context_modules:
  - id: inline-eval
    type: evaluation
    description: Inline evaluation checklist.
    inline: |
      # Evaluation

      Verify the release summary includes commits from the window.
    applies_to:
      stages: [verification]
      success_criteria: [delivered]
---
# Release summary [success:delivered]

Generate the release summary.
`);
  const report = await checkPackage(filePath);
  assert.equal(report.status, "pass");
  assert.equal(report.check_version, "0.6");
  assert.equal(report.coverage.criteria[0].enforceable, true);
  assert.equal(report.coverage.evaluation_modules[0].inline, true);
  assert.equal(report.coverage.evaluation_modules[0].path, null);
  assert.equal(report.coverage.prerequisites.length, 2);
  assert.equal(report.coverage.prerequisites[0].required, true);
  assert.equal(report.coverage.prerequisites[1].required, false);
  assert.equal(report.coverage.prerequisites[1].when_missing, "Fall back to commit messages.");
});
