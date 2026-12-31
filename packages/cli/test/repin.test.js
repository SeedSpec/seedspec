import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import test from "node:test";

const execute = promisify(execFile);
const cli = new URL("../bin/seedspec.js", import.meta.url);

function seedspec(...args) {
  return execute(process.execPath, [cli.pathname, ...args]);
}

async function seedspecFails(...args) {
  try {
    await seedspec(...args);
  } catch (error) {
    return error;
  }
  assert.fail(`seedspec ${args.join(" ")} should exit nonzero`);
}

function spec(id, { bundled = "", body = `# ${id}\n` } = {}) {
  return `---
id: ${id}
name: ${id}
version: "1.0.0"
target_protocol: "0.6"
${bundled}---
${body}`;
}

async function writePackage(root, source) {
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, "SPEC.md"), source, "utf8");
}

async function snapshot(files) {
  return Promise.all(files.map((file) => readFile(file, "utf8")));
}

// root -> child -> grandchild, all directory packages, with empty digests so
// the first repin fills them.
async function threeLevelTree() {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-repin-"));
  const child = path.join(root, "bundled-packages/child");
  const grandchild = path.join(child, "bundled-packages/grandchild");
  await writePackage(grandchild, spec("grandchild"));
  await writePackage(child, spec("child", {
    bundled: `bundled_packages:
  # The grandchild is pinned here.
  - id: grandchild
    version: "1.0.0"
    digest: ""   # filled by repin
    path: bundled-packages/grandchild/SPEC.md
`
  }));
  await writePackage(root, spec("root", {
    bundled: `bundled_packages:
  - id: child
    version: "1.0.0"
    digest:
    path: bundled-packages/child/SPEC.md
    optional: true
`
  }));
  await seedspec("repin", root);
  return {
    root,
    files: [
      path.join(root, "SPEC.md"),
      path.join(child, "SPEC.md"),
      path.join(grandchild, "SPEC.md")
    ]
  };
}

function digestLines(source) {
  return source.split("\n").filter((line) => /digest:/u.test(line));
}

test("repin fills empty digests and leaves a valid tree", async () => {
  const { root, files } = await threeLevelTree();
  await seedspec("validate", root);
  const [rootSpec, childSpec] = await snapshot(files);
  assert.match(rootSpec, /^ {4}digest: sha256:[0-9a-f]{64}$/mu);
  assert.match(childSpec, /^ {4}digest: "sha256:[0-9a-f]{64}" {3}# filled by repin$/mu);
  assert.match(childSpec, /# The grandchild is pinned here\./u);
});

test("repin re-pins every level above an edited grandchild", async () => {
  const { root, files } = await threeLevelTree();
  const [rootBefore, childBefore] = await snapshot(files);
  await writeFile(files[2], spec("grandchild", { body: "# grandchild\n\nEdited.\n" }), "utf8");
  await assert.rejects(seedspec("validate", root), /BUNDLED_PACKAGE_IDENTITY_MISMATCH/u);

  const { stdout } = await seedspec("repin", root, "--json");
  const report = JSON.parse(stdout);
  assert.equal(report.status, "repinned");
  assert.deepEqual(report.pins.map(({ id, parent, changed }) => [id, parent, changed]), [
    ["grandchild", "child", true],
    ["child", "root", true]
  ]);
  assert.deepEqual(report.files.sort(), [files[0], files[1]].sort());
  assert.equal(report.pins[0].file, files[1]);
  assert.equal(report.pins[0].line, 10);
  assert.equal(report.notices.length, 2);
  assert.match(report.notices[0], /grandchild@1\.0\.0 has a new digest under the same version/u);

  const [rootAfter, childAfter] = await snapshot(files);
  for (const [before, after] of [[rootBefore, rootAfter], [childBefore, childAfter]]) {
    assert.notDeepEqual(digestLines(after), digestLines(before));
    assert.equal(
      after.replace(/sha256:[0-9a-f]{64}/gu, "PIN"),
      before.replace(/sha256:[0-9a-f]{64}/gu, "PIN")
    );
  }
  const validation = await seedspec("validate", root);
  assert.match(validation.stdout, new RegExp(`Digest: ${report.package.digest_after}`, "u"));
});

test("repin --check passes without drift and fails on drift without writing", async () => {
  const { root, files } = await threeLevelTree();
  const clean = await seedspec("repin", root, "--check");
  assert.match(clean.stdout, /^PASS 2 pin\(s\) in root@1\.0\.0 match their packages$/mu);

  await writeFile(files[2], spec("grandchild", { body: "# grandchild\n\nEdited.\n" }), "utf8");
  const before = await snapshot(files);
  const drift = await seedspecFails("repin", root, "--check");
  assert.equal(drift.code, 1);
  assert.match(drift.stdout, /^DRIFT grandchild@1\.0\.0 \(path\) in child$/mu);
  assert.match(drift.stdout, /^DRIFT 2 of 2 pin\(s\) in root@1\.0\.0; run seedspec repin to update 2 file\(s\)$/mu);
  assert.match(drift.stdout, /^Notice: /mu);
  assert.deepEqual(await snapshot(files), before);

  const json = await seedspecFails("repin", root, "--check", "--json");
  const report = JSON.parse(json.stdout);
  assert.equal(report.status, "drift");
  assert.equal(report.check, true);
  assert.ok(report.pins.every(({ old_digest, new_digest, changed }) => changed === (old_digest !== new_digest)));
  assert.deepEqual(await snapshot(files), before);
});

test("repin refuses an id or version mismatch and writes nothing", async () => {
  const { root, files } = await threeLevelTree();
  await writeFile(files[2], spec("grandchild", { body: "# grandchild\n\nEdited.\n" }), "utf8");
  const childSource = await readFile(files[1], "utf8");
  await writeFile(files[1], childSource.replace('version: "1.0.0"\ntarget', 'version: "1.1.0"\ntarget'), "utf8");
  const before = await snapshot(files);

  const error = await seedspecFails("repin", root);
  assert.match(error.stderr, /BUNDLED_PACKAGE_IDENTITY_MISMATCH/u);
  assert.match(error.stderr, /version: declared 1\.0\.0; bundled 1\.1\.0/u);
  assert.deepEqual(await snapshot(files), before);

  const renamed = before[2].replace("id: grandchild", "id: grandchild-renamed");
  await writeFile(files[1], childSource, "utf8");
  await writeFile(files[2], renamed, "utf8");
  const idError = await seedspecFails("repin", root);
  assert.match(idError.stderr, /id: declared grandchild; bundled grandchild-renamed/u);
  assert.deepEqual(await snapshot(files), [before[0], childSource, renamed]);
});

test("repin pins an inline child with the single-file digest of its bytes", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-repin-inline-"));
  await writePackage(root, spec("root", {
    bundled: `bundled_packages:
  - id: inline-child
    version: "1.0.0"
    digest: sha256:0000000000000000000000000000000000000000000000000000000000000000
    inline: |
      ---
      id: inline-child
      name: Inline child
      version: "1.0.0"
      target_protocol: "0.6"
      ---
      # Inline child
`
  }));
  const inline = `---
id: inline-child
name: Inline child
version: "1.0.0"
target_protocol: "0.6"
---
# Inline child
`;
  const singleFile = await mkdtemp(path.join(os.tmpdir(), "seedspec-repin-inline-bytes-"));
  await writeFile(path.join(singleFile, "child.md"), inline, "utf8");
  const expected = (await seedspec("digest", path.join(singleFile, "child.md"))).stdout.trim();

  const report = JSON.parse((await seedspec("repin", root, "--json")).stdout);
  assert.equal(report.pins[0].source, "inline");
  assert.equal(report.pins[0].new_digest, expected);
  assert.equal(report.pins[0].line, 9);
  await seedspec("validate", root);
});

test("repin re-pins a single-file root through nested inline children", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-repin-single-"));
  const file = path.join(root, "SPEC.md");
  await writeFile(file, spec("single-root", {
    bundled: `bundled_packages:
  - id: inline-child
    version: "1.0.0"
    digest: ""
    inline: |
      ---
      id: inline-child
      name: Inline child
      version: "1.0.0"
      target_protocol: "0.6"
      bundled_packages:
        - id: inline-grandchild
          version: "1.0.0"
          digest:
          inline: |
            ---
            id: inline-grandchild
            name: Inline grandchild
            version: "1.0.0"
            target_protocol: "0.6"
            ---
            # Inline grandchild
      ---
      # Inline child
`
  }), "utf8");
  const first = JSON.parse((await seedspec("repin", file, "--json")).stdout);
  assert.deepEqual(first.pins.map(({ id, parent }) => [id, parent]), [
    ["inline-grandchild", "inline-child"],
    ["inline-child", "single-root"]
  ]);
  assert.deepEqual(first.pins.map(({ file: pinned }) => pinned), [file, file]);
  await seedspec("validate", file);
  await seedspec("repin", file, "--check");

  const source = await readFile(file, "utf8");
  await writeFile(file, source.replace("# Inline grandchild", "# Inline grandchild, edited"), "utf8");
  const drift = await seedspecFails("repin", file, "--check");
  assert.match(drift.stdout, /^DRIFT 2 of 2 pin\(s\) in single-root@1\.0\.0/mu);
  await seedspec("repin", file);
  await seedspec("validate", file);
  await seedspec("repin", file, "--check");
});

test("repin edits bundled_packages declared in seedspec.yaml", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-repin-base-"));
  await writePackage(path.join(root, "bundled-packages/child"), spec("child"));
  await writeFile(path.join(root, "SPEC.md"), "---\nname: root\n---\n# root\n", "utf8");
  const manifest = `id: root
version: "1.0.0"
target_protocol: "0.6"
bundled_packages:
  - {id: child, version: "1.0.0", digest: 'sha256:1111111111111111111111111111111111111111111111111111111111111111', path: bundled-packages/child/SPEC.md}
`;
  await writeFile(path.join(root, "seedspec.yaml"), manifest, "utf8");
  const report = JSON.parse((await seedspec("repin", root, "--json")).stdout);
  assert.equal(report.pins[0].file, path.join(root, "seedspec.yaml"));
  const after = await readFile(path.join(root, "seedspec.yaml"), "utf8");
  assert.equal(after, manifest.replace(/sha256:1{64}/u, report.pins[0].new_digest));
  await seedspec("validate", root);
});

test("repin writes nothing when the re-pinned tree does not validate", async () => {
  const { root, files } = await threeLevelTree();
  await writeFile(files[2], spec("grandchild", { body: "   \n" }), "utf8");
  const before = await snapshot(files);
  const error = await seedspecFails("repin", root);
  assert.match(error.stderr, /REPIN_INVALID_RESULT/u);
  assert.match(error.stderr, /EMPTY_SPEC/u);
  assert.ok(error.stderr.includes(files[2]), "errors name the real file, not the staging copy");
  assert.deepEqual(await snapshot(files), before);
});
