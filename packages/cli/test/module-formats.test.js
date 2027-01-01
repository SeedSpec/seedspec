import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

const execute = promisify(execFile);
const cli = fileURLToPath(new URL("../bin/seedspec.js", import.meta.url));
const fixture = fileURLToPath(
  new URL("../../protocol/conformance/fixtures/module-formats/", import.meta.url)
);

test("validate lists each declared module format and its status", async () => {
  const { stdout } = await execute(process.execPath, [cli, "validate", fixture]);
  assert.match(stdout, /Module card-text-fits: dev\.seedspec\.behavior\/0\.3 — built-in, valid/u);
  assert.match(stdout, /Module print-cards: dev\.seedspec\.skill\/1 — built-in, valid/u);
  assert.match(stdout, /Module brand: dev\.seedspec\.design\/0\.1 — built-in, valid/u);
});

test("validate reports invalid module content with its format errors", async () => {
  const root = path.join(await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-formats-")), "package");
  await cp(fixture, root, { recursive: true });
  const behavior = path.join(root, "context-modules/card-text-fits/BEHAVIOR.md");
  await writeFile(behavior, (await readFile(behavior, "utf8")).replace("## Recovery", "## Fix"));
  await assert.rejects(
    execute(process.execPath, [cli, "validate", root]),
    (error) => /MODULE_FORMAT_INVALID/u.test(error.stderr) && /missing ## Recovery/u.test(error.stderr)
  );
});

test("design-table prints the values table and --write refreshes a stale one", async () => {
  const root = path.join(await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-design-")), "package");
  await cp(fixture, root, { recursive: true });
  const design = path.join(root, "context-modules/brand/DESIGN.md");
  const printed = await execute(process.execPath, [cli, "design-table", design]);
  assert.match(printed.stdout, /^<!-- generated:start /u);
  assert.match(printed.stdout, /\| `color\.accent` \| color \| #b8422e \| {2}\| `card-number` background-color \|/u);

  const tokens = path.join(root, "context-modules/brand/tokens/light.tokens.json");
  await writeFile(tokens, (await readFile(tokens, "utf8")).replace("#b8422e", "#a8422e").replace("0.722", "0.659"));
  await assert.rejects(execute(process.execPath, [cli, "validate", root]), /MODULE_FORMAT_INVALID/u);
  const written = await execute(process.execPath, [cli, "design-table", design, "--write"]);
  assert.match(written.stdout, /^Updated: /u);
  assert.match(await readFile(design, "utf8"), /#a8422e/u);
  await execute(process.execPath, [cli, "validate", root]);
});

const ownerVendor = fileURLToPath(
  new URL("../../protocol/conformance/fixtures/owner-vendor/", import.meta.url)
);

test("owner and bundled vendor package: validate, lock, and verify-lock", async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-owner-vendor-"));
  const root = path.join(work, "package");
  await cp(ownerVendor, root, { recursive: true });
  const lockFile = path.join(work, "seedspec.lock.json");

  await execute(process.execPath, [cli, "validate", root]);
  await execute(process.execPath, [cli, "lock", root, "--output", lockFile]);
  const lock = JSON.parse(await readFile(lockFile, "utf8"));
  assert.equal(lock.protocol_release, "0.7.0");
  assert.deepEqual(lock.packages[0].format_schemas, []);
  assert.match((await execute(process.execPath, [cli, "verify-lock", lockFile])).stdout, /PASS study-cards/u);

  const vendorRule = path.join(root, "bundled-packages/print-kit/context-modules/bleed-margins/BEHAVIOR.md");
  await writeFile(vendorRule, (await readFile(vendorRule, "utf8")).replace("strength: must", "strength: may"));
  await assert.rejects(execute(process.execPath, [cli, "validate", root]), /digest/iu);
  await assert.rejects(execute(process.execPath, [cli, "verify-lock", lockFile]));
});

test("validate, inspect, and check reject overrides outside a declared intent format", async () => {
  const root = path.join(await mkdtemp(path.join(os.tmpdir(), "seedspec-cli-overrides-")), "package");
  await cp(ownerVendor, root, { recursive: true });
  const spec = path.join(root, "SPEC.md");
  await writeFile(spec, (await readFile(spec, "utf8")).replace(
    '    path: context-modules/decisions/INTENT.md\n    format: { id: dev.seedspec.intent, version: "0.2" }\n',
    "    path: context-modules/decisions/INTENT.md\n"
  ));
  const intent = path.join(root, "context-modules/decisions/INTENT.md");
  await writeFile(intent, (await readFile(intent, "utf8"))
    .replace("format: dev.seedspec.intent/0.2\n", "")
    .replace("module: print-kit/bleed-margins", "module: org.example.nope/x"));

  for (const command of [["validate"], ["inspect", "--json"], ["check"]]) {
    await assert.rejects(execute(process.execPath, [cli, command[0], root, ...command.slice(1)]), (error) => {
      assert.match(error.stderr, /\[OVERRIDES_WITHOUT_INTENT_FORMAT\] Context module decisions lists overrides that would not apply/u);
      assert.match(error.stderr, / {2}- add format: \{ id: dev\.seedspec\.intent, version: "0\.2" \} to its context_modules entry and format: dev\.seedspec\.intent\/0\.2 to its frontmatter/u);
      return true;
    });
  }
  await execute(process.execPath, [cli, "validate", ownerVendor]);
});
