import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

const execute = promisify(execFile);
const cli = fileURLToPath(new URL("../bin/seedspec.js", import.meta.url));
const fixture = (name) => fileURLToPath(
  new URL(`../../protocol/conformance/fixtures/${name}/`, import.meta.url)
);

test("validate prints hint warnings and host-type info and still exits 0", async () => {
  const mismatch = await execute(process.execPath, [cli, "validate", fixture("file-name-mismatch-0.7")]);
  assert.match(mismatch.stdout, /^Protocol: 0\.7$/mu);
  assert.match(
    mismatch.stdout,
    /^Warning \[MODULE_FILE_NAME_HINT\]: Context module hubspot-ui is type behavior but its file POLICY\.md is the canonical name for type policy/mu
  );
  const host = await execute(process.execPath, [cli, "validate", fixture("host-module-type-0.7")]);
  assert.match(host.stdout, /^Info \[HOST_MODULE_TYPE\]: Context module template has host-defined type canvasview\.template/mu);
  const unknown = await execute(process.execPath, [cli, "validate", fixture("unknown-module-type-0.7")]);
  assert.match(unknown.stdout, /^Warning \[UNKNOWN_MODULE_TYPE\]: .* Did you mean behavior\?$/mu);
});

test("validate of a 0.6 package reports its own family and no hint diagnostics", async () => {
  const { stdout } = await execute(process.execPath, [cli, "validate", fixture("file-name-mismatch-0.6")]);
  assert.match(stdout, /^Protocol: 0\.6$/mu);
  assert.doesNotMatch(stdout, /Warning|Info/u);
});

test("module list --type accepts the 0.7 types, their plurals, and host-defined types", async () => {
  const list = async (name, type) => JSON.parse((await execute(process.execPath, [
    cli, "module", "list", fixture(name), "--type", type, "--json"
  ])).stdout);
  for (const [type, ids] of [
    ["asset", ["brand-assets"]],
    ["fixtures", ["sample-deals", "empty-states"]],
    ["connection", ["crm"]],
    ["environments", ["dev"]],
    ["dependencies", ["libraries"]]
  ]) {
    const listing = await list("module-types-0.7", type);
    assert.deepEqual(listing.modules.map(({ ref }) => ref), ids, type);
  }
  const host = await list("host-module-type-0.7", "canvasview.template");
  assert.equal(host.filters.type, "canvasview.template");
  assert.deepEqual(host.modules.map(({ ref }) => ref), ["template"]);
  const typo = await execute(process.execPath, [cli, "module", "list", fixture("module-types-0.7"), "--type", "conection"])
    .then(() => assert.fail("a misspelled type should fail"), (failure) => failure);
  assert.match(typo.stderr, /UNKNOWN_MODULE_TYPE/u);
});
