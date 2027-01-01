import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

const execute = promisify(execFile);
const cli = fileURLToPath(new URL("../bin/seedspec.js", import.meta.url));
const fixtures = fileURLToPath(new URL("../../protocol/conformance/fixtures/", import.meta.url));
const ownerVendor = path.join(fixtures, "owner-vendor");
const moduleFormats = path.join(fixtures, "module-formats");

function seedspec(...args) {
  return execute(process.execPath, [cli, ...args]);
}

function failing(...args) {
  return seedspec(...args).then(() => assert.fail(`seedspec ${args.join(" ")} should fail`), (failure) => failure);
}

test("module list shows every module by type, bundled ones as <package>/<module>", async () => {
  const { stdout } = await seedspec("module", "list", ownerVendor);
  assert.match(stdout, /^study-cards@1\.0\.0: 5 context modules \(3 in bundled packages\)\n/u);
  assert.match(stdout, /\nintent \(1\)\n {2}decisions {2}context-modules\/decisions\/INTENT\.md {2}\[dev\.seedspec\.intent\/0\.2\]\n {4}Owner decisions/u);
  assert.match(stdout, /\nskill \(1\)\n {2}print-kit\/print-pdf {2}bundled-packages\/print-kit\/context-modules\/print-pdf\/SKILL\.md/u);
  assert.match(stdout, /\nbehavior \(2\)\n {2}answers-upright .*\n.*\n {2}print-kit\/bleed-margins /u);

  const listing = JSON.parse((await seedspec("module", "list", ownerVendor, "--json")).stdout);
  assert.equal(listing.package.id, "study-cards");
  assert.deepEqual(listing.modules.map(({ ref, type, package: vendor }) => [ref, type, vendor ?? null]), [
    ["decisions", "intent", null],
    ["answers-upright", "behavior", null],
    ["print-kit/bleed-margins", "behavior", "print-kit"],
    ["print-kit/print-pdf", "skill", "print-kit"],
    ["print-kit/paper-sizes", "reference", "print-kit"]
  ]);
  assert.equal(listing.modules[2].path, "bundled-packages/print-kit/context-modules/bleed-margins/BEHAVIOR.md");
  assert.ok(listing.modules.every((module) => module.description));
});

test("module list filters by type word and by stage", async () => {
  const behaviors = JSON.parse((await seedspec("module", "list", ownerVendor, "--type", "behaviors", "--json")).stdout);
  assert.deepEqual(behaviors.modules.map(({ ref }) => ref), ["answers-upright", "print-kit/bleed-margins"]);
  assert.match((await seedspec("module", "list", ownerVendor, "--type", "behavior")).stdout, /2 context modules \(1 in bundled packages\), type behavior/u);
  const verification = JSON.parse((await seedspec("module", "list", moduleFormats, "--stage", "verification", "--json")).stdout);
  assert.ok(verification.modules.some(({ ref }) => ref === "acceptance"));
  const authoring = JSON.parse((await seedspec("module", "list", moduleFormats, "--stage", "authoring", "--json")).stdout);
  assert.ok(!authoring.modules.some(({ ref }) => ref === "acceptance"));
  assert.equal(authoring.modules.length, verification.modules.length - 1);
  assert.match((await failing("module", "list", ownerVendor, "--type", "checks")).stderr, /\[UNKNOWN_MODULE_TYPE\]/u);
});

test("module show prints the entrypoint and the files beside it", async () => {
  const { stdout } = await seedspec("module", "show", moduleFormats, "brand");
  assert.match(stdout, /^brand \[design\] in study-cards@0\.3\.0\nDescription: Card colours and type\.\nEntrypoint: context-modules\/brand\/DESIGN\.md\nFormat: dev\.seedspec\.design\/0\.1\nFiles beside the entrypoint:\n {2}tokens\/light\.tokens\.json \(\d+ bytes\)\n\n---\n/u);
  const shown = JSON.parse((await seedspec("module", "show", ownerVendor, "print-kit/bleed-margins", "--json")).stdout);
  assert.equal(shown.module.package, "print-kit");
  assert.match(shown.entrypoint, /## Outcome/u);
  assert.deepEqual(shown.files, []);
  assert.equal(JSON.parse((await seedspec("module", "show", ownerVendor, "bleed-margins", "--json")).stdout).module.ref, "print-kit/bleed-margins");
  assert.match((await failing("module", "show", ownerVendor, "nope")).stderr, /\[UNKNOWN_MODULE\] nope is not a context module of study-cards/u);
});

test("module verify reports each module's format status and the package digest", async () => {
  const digest = (await seedspec("digest", moduleFormats)).stdout.trim();
  const { stdout } = await seedspec("module", "verify", moduleFormats);
  assert.match(stdout, new RegExp(`^Valid SeedSpec package: study-cards@0\\.3\\.0\\nDigest: ${digest}\\n`, "u"));
  assert.match(stdout, /\n {2}card-text-fits \[behavior\] dev\.seedspec\.behavior\/0\.3: valid\n/u);
  assert.match(stdout, /\n {2}print-cards \[skill\] dev\.seedspec\.skill\/1: valid\n/u);
  const one = JSON.parse((await seedspec("module", "verify", moduleFormats, "brand", "--json")).stdout);
  assert.deepEqual(one.modules.map(({ ref, status }) => [ref, status]), [["brand", "valid"]]);

  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-module-verify-"));
  try {
    await cp(moduleFormats, path.join(root, "package"), { recursive: true });
    await writeFile(path.join(root, "package/context-modules/card-text-fits/BEHAVIOR.md"), "---\nformat: dev.seedspec.behavior/0.3\nstrength: always\n---\n# Broken\n");
    assert.notEqual((await failing("module", "verify", path.join(root, "package"))).code, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("module sync is the new name; modules sync still works", async () => {
  for (const command of ["module", "modules"]) {
    const { stdout } = await seedspec(command, "sync", moduleFormats);
    assert.match(stdout, /in sync|No undeclared/iu, command);
  }
});
