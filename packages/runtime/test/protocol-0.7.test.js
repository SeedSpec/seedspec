import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdtemp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { acceptedProtocolFamilies, familySchemaDirectory } from "@seedspec/protocol";
import {
  collectDiagnostics,
  computePackageDigest,
  contentWarnings,
  formatContents,
  formatDiagnostics,
  protocolVersion,
  repinPackage,
  scanPackageContents,
  validatePackage
} from "../src/index.js";

const fixtures = fileURLToPath(new URL("../../protocol/conformance/fixtures/", import.meta.url));

// The 0.6.3 release manifest's schema digests. 0.7 tooling ships these bytes
// unchanged and validates 0.6 packages against them.
const RELEASE_0_6_3 = [
  ["conformance-report.schema.json", "sha256:b1c01837d4c6353320626230d66ada1c41f9e1b0f9334a0b03823e0722503a95"],
  ["conformance.schema.json", "sha256:4da54b742c84685eb59c915058825dafa4e0c6cf7ba5224fd298419cf01514ee"],
  ["design-tokens-dtcg-2025.10.schema.json", "sha256:cb88d5e17265e9b2671bc2026204c5d0c126e345699599257b5f8930341ad992"],
  ["module-behavior.schema.json", "sha256:42c86873d22a4e165c654c8561b3b0cb5854f3f180efd096f9417e427ba59b85"],
  ["module-design.schema.json", "sha256:9a246bf4b818184ab4226110e71c35bb7f82a469109d4df841d647a4cab7ac1b"],
  ["module-evaluation.schema.json", "sha256:b4e85776a3bae1ad7ee8f403a6a8bd9cba1394500de10086c01995e049574902"],
  ["module-formats.json", "sha256:d08b6648db584b11dee984a504079d6ee048d368087f7f0ec3ba1a0d9cd463dc"],
  ["module-formats.schema.json", "sha256:26c5b91bafa447e530f35b43776a7d3aaf3d13997d074b765f573aaa4d9c26ba"],
  ["module-implementation-profile.schema.json", "sha256:658db3fdfa305302e4f54e8312ad7f32acd49af50c30489422991acba40d2fbd"],
  ["module-intent.schema.json", "sha256:8a599621242e3490d812ae5016e037f42fab1e4f0475544779c56ec981a7bf39"],
  ["module-policy.schema.json", "sha256:d3f01b832070712f501e33aa6102bca5f8f2551566477741fc23d306e64d600f"],
  ["module-reference.schema.json", "sha256:837ed7eb1dce98d6c813c156ec0fde0dcbb6b59778e5a3afa0db05302feac568"],
  ["module-skill.schema.json", "sha256:dd1693e490ef8d67cfcff9e8b85de9a974a3196525a1ab7bdd7c09522dfcb4e9"],
  ["seedspec.schema.json", "sha256:1467bc5d302e8e17adb365eeb7657f450c8fa643e75f2cc57d45068f3e31ec21"]
];

async function workspace() {
  return mkdtemp(path.join(os.tmpdir(), "seedspec-0.7-"));
}

async function put(root, relativePath, content) {
  const target = path.join(root, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
  return target;
}

async function inlineTypePackage(type, target = "0.7") {
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: typed
name: Typed
version: "1.0.0"
target_protocol: "${target}"
context_modules:
  - id: notes
    type: ${type}
    description: A module with type ${type}.
    inline: Read me.
---
# Typed
`);
  return root;
}

test("0.7 tooling accepts 0.5, 0.6 and 0.7 and ships the 0.6.3 schemas byte for byte", async () => {
  assert.equal(protocolVersion, "0.7");
  assert.deepEqual([...acceptedProtocolFamilies], ["0.5", "0.6", "0.7"]);
  const directory = familySchemaDirectory("0.6");
  assert.deepEqual((await readdir(directory)).sort(), RELEASE_0_6_3.map(([name]) => name));
  for (const [name, digest] of RELEASE_0_6_3) {
    const bytes = await readFile(path.join(directory, name));
    assert.equal(`sha256:${createHash("sha256").update(bytes).digest("hex")}`, digest, name);
  }
  assert.equal(familySchemaDirectory("0.5"), directory);
});

test("unknown bare types warn with a did-you-mean; dotted types are info", async () => {
  const cases = [
    ["behaviour", "behavior"],
    ["polcy", "policy"],
    ["eval", "evaluation"],
    ["profile", "implementation-profile"],
    ["assets", "asset"],
    ["dependencies", "dependency"],
    ["fixtures", "fixture"],
    ["widget", null]
  ];
  for (const [type, suggestion] of cases) {
    const [diagnostic, ...rest] = collectDiagnostics(await validatePackage(await inlineTypePackage(type)));
    assert.equal(rest.length, 0);
    assert.equal(diagnostic.level, "warning");
    assert.equal(diagnostic.code, "UNKNOWN_MODULE_TYPE");
    assert.equal(diagnostic.message.includes("Did you mean"), suggestion !== null, type);
    if (suggestion) assert.match(diagnostic.message, new RegExp(`Did you mean ${suggestion}\\?$`, "u"));
  }
  const host = collectDiagnostics(await validatePackage(await inlineTypePackage("canvasview.template")));
  assert.deepEqual(host.map(({ level, code }) => [level, code]), [["info", "HOST_MODULE_TYPE"]]);
  for (const type of ["behaviour", "canvasview.template", "connection"]) {
    await assert.rejects(validatePackage(await inlineTypePackage(type, "0.6")), { code: "INVALID_MANIFEST" });
  }
});

test("built-in types and inline modules raise no diagnostics", async () => {
  for (const type of ["asset", "fixture", "connection", "environment", "dependency", "reference"]) {
    assert.deepEqual(collectDiagnostics(await validatePackage(await inlineTypePackage(type))), []);
  }
});

test("a file-name hint mismatch warns only when the name is another type's canonical name", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: hints
name: Hints
version: "1.0.0"
context_modules:
  - { id: rules, type: behavior, description: Lower-case policy name., path: context-modules/rules/policies.md }
  - { id: skill-named, type: reference, description: A reference named SKILL.md., path: context-modules/skill-named/SKILL.md }
  - { id: readme, type: behavior, description: A neutral name., path: context-modules/readme/README.md }
  - { id: own, type: fixture, description: Its own singular name., path: context-modules/own/FIXTURE.md }
---
# Hints
`);
  for (const file of ["rules/policies.md", "skill-named/SKILL.md", "readme/README.md", "own/FIXTURE.md"]) {
    await put(root, `context-modules/${file}`, "# Notes\n");
  }
  const record = await validatePackage(root);
  assert.equal(record.protocolFamily, "0.7");
  assert.deepEqual(
    collectDiagnostics(record).map(({ code, module }) => [code, module]),
    [["MODULE_FILE_NAME_HINT", "rules"], ["MODULE_FILE_NAME_HINT", "skill-named"]]
  );
});

test("diagnostics of bundled children are collected and labelled with their package", async () => {
  const root = await workspace();
  const child = path.join(root, "bundled-packages", "child");
  await put(child, "SPEC.md", `---
id: child
name: Child
version: "1.0.0"
context_modules:
  - { id: notes, type: behaviour, description: Misspelled., inline: Notes. }
---
# Child
`);
  const digest = await computePackageDigest(child);
  await put(root, "SPEC.md", `---
id: parent
name: Parent
version: "1.0.0"
bundled_packages:
  - { id: child, version: "1.0.0", digest: "${digest}", path: bundled-packages/child/SPEC.md }
---
# Parent
`);
  const record = await validatePackage(root);
  const diagnostics = collectDiagnostics(record);
  assert.deepEqual(diagnostics.map(({ package: id, code }) => [id, code]), [["child", "UNKNOWN_MODULE_TYPE"]]);
  assert.match(formatDiagnostics(diagnostics, "parent")[0], /^Warning \[UNKNOWN_MODULE_TYPE\] in child: /u);
});

test("the new formats check only local material and never reach the network", async () => {
  const record = await validatePackage(path.join(fixtures, "module-types-0.7"));
  assert.deepEqual(
    record.moduleFormats.map(({ id, format, status }) => [id, format, status]),
    [
      ["brand-assets", "dev.seedspec.asset/0.1", "valid"],
      ["sample-deals", "dev.seedspec.fixture/0.1", "valid"],
      ["crm", "dev.seedspec.connection/0.1", "valid"],
      ["dev", "dev.seedspec.environment/0.1", "valid"],
      ["libraries", "dev.seedspec.dependency/0.1", "valid"],
      ["empty-states", null, "unformatted"]
    ]
  );
  assert.deepEqual(record.manifest.linked_files.map(({ id }) => id), ["dev-image", "card-engine"]);
});

test("an inline module cannot point a built-in format at files", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: inline-asset
name: Inline asset
version: "1.0.0"
context_modules:
  - id: logo
    type: asset
    description: Inline assets have no module root.
    format: { id: dev.seedspec.asset, version: "0.1" }
    inline: |
      ---
      name: logo
      description: The logo.
      format: dev.seedspec.asset/0.1
      assets:
        - { path: logo.svg }
      ---
      # Logo
---
# Inline asset
`);
  await assert.rejects(validatePackage(root), (error) => (
    error.code === "MODULE_FORMAT_INVALID" && error.details.some((detail) => detail.includes("inline module has no module root"))
  ));
});

test("a type-mismatch error suggests the format's type only when the declared type is close to it", async () => {
  await assert.rejects(
    validatePackage(path.join(fixtures, "invalid-format-type-typo-0.7")),
    (error) => error.code === "MODULE_FORMAT_TYPE_MISMATCH" && /but has type conection\. Did you mean connection\?$/u.test(error.message)
  );
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: mismatch
name: Mismatch
version: "1.0.0"
context_modules:
  - { id: rules, type: policy, description: A policy with a behavior format., path: context-modules/rules/POLICY.md, format: { id: dev.seedspec.behavior } }
---
# Mismatch
`);
  await put(root, "context-modules/rules/POLICY.md", "# Rules\n");
  await assert.rejects(
    validatePackage(root),
    (error) => error.code === "MODULE_FORMAT_TYPE_MISMATCH" && !error.message.includes("Did you mean")
  );
});

test("hidden files are counted, listed with --verbose, and reported as a content warning", async () => {
  const record = await validatePackage(path.join(fixtures, "dot-paths-0.7"));
  assert.deepEqual(record.hiddenRoots, ["context-modules/dev-env"]);
  const contents = await scanPackageContents(record);
  assert.equal(contents.hidden_files, 2);
  assert.deepEqual(contents.hidden.map(({ path: file, location }) => [file, location.module]), [
    ["context-modules/dev-env/.devcontainer/devcontainer.json", "dev-env"],
    ["context-modules/dev-env/.tool-versions", "dev-env"]
  ]);
  assert.deepEqual(contentWarnings(contents).map(({ code, count }) => [code, count]), [["CONTAINS_HIDDEN_FILES", 2]]);
  assert.deepEqual(formatContents(contents), ["Hidden files (dot paths): 2"]);
  assert.deepEqual(formatContents(contents, { verbose: true }).slice(1), [
    "Hidden files:",
    "  context-modules/dev-env/.devcontainer/devcontainer.json  91 bytes  module dev-env (context-modules/dev-env)",
    "  context-modules/dev-env/.tool-versions  18 bytes  module dev-env (context-modules/dev-env)"
  ]);
  const plain = await scanPackageContents(await validatePackage(path.join(fixtures, "module-types-0.7")));
  assert.equal(plain.hidden_files, 0);
  assert.deepEqual(formatContents(plain, { verbose: true }).filter((line) => line.startsWith("Hidden")), []);
});

test("a module that sits directly in context-modules/ allows no dot paths", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: loose
name: Loose
version: "1.0.0"
context_modules:
  - { id: notes, type: reference, description: Notes., path: context-modules/NOTES.md }
---
# Loose
`);
  await put(root, "context-modules/NOTES.md", "# Notes\n");
  await put(root, "context-modules/.cache/notes.json", "{}\n");
  await assert.rejects(validatePackage(root), {
    code: "UNSAFE_PACKAGE_CONTENT",
    message: "Hidden path (dot path) is allowed only inside a context module's directory: context-modules/.cache"
  });
});

test("a 0.6 package may bundle a 0.7 child whose module directories hold dot paths", async () => {
  const root = await workspace();
  await cp(path.join(fixtures, "dot-paths-0.7"), path.join(root, "bundled-packages", "dev-kit"), { recursive: true });
  const child = await validatePackage(path.join(root, "bundled-packages", "dev-kit"));
  await put(root, "SPEC.md", `---
id: older-parent
name: Older parent
version: "1.0.0"
target_protocol: "0.6"
bundled_packages:
  - { id: example.dot-paths, version: "1.0.0", digest: "${child.digest}", path: bundled-packages/dev-kit/SPEC.md }
---
# Older parent
`);
  const record = await validatePackage(root);
  assert.deepEqual(record.hiddenRoots, ["bundled-packages/dev-kit/context-modules/dev-env"]);
  await put(root, "bundled-packages/.cache/index.json", "{}\n");
  await assert.rejects(validatePackage(root), {
    code: "UNSAFE_PACKAGE_CONTENT",
    message: "Package path is not portable ASCII: bundled-packages/.cache"
  });
});

test("repin re-pins a child whose module directory holds dot paths", async () => {
  const root = await workspace();
  await cp(path.join(fixtures, "dot-paths-bundled-0.7"), root, { recursive: true });
  await put(root, "bundled-packages/dev-kit/context-modules/dev-env/.tool-versions", "nodejs 24\npnpm 10\npython 3.13\n");
  await assert.rejects(validatePackage(root), { code: "BUNDLED_PACKAGE_IDENTITY_MISMATCH" });
  const result = await repinPackage(root);
  assert.equal(result.status, "repinned");
  assert.equal((await validatePackage(root)).digest, result.package.digest_after);
  await put(root, "bundled-packages/dev-kit/.env", "TOKEN=\n");
  await assert.rejects(repinPackage(root), (error) => error.code === "REPIN_INVALID_RESULT"
    && error.details.some((line) => line.includes("Hidden path (dot path) is allowed only inside a context module's directory")));
});
