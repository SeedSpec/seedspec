import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  createLock,
  formatModuleFormats,
  loadBuiltInFormats,
  parseSpecSource,
  updateDesignTable,
  validatePackage,
  validateSpecSource,
  verifyLock
} from "../src/index.js";
import { compileConfigurationSchema } from "../src/schema.js";

const fixture = fileURLToPath(
  new URL("../../protocol/conformance/fixtures/module-formats/", import.meta.url)
);
const TYPES = [
  "intent",
  "skill",
  "behavior",
  "evaluation",
  "policy",
  "reference",
  "implementation-profile",
  "design",
  "asset",
  "fixture",
  "connection",
  "environment",
  "dependency"
];

async function copyFixture() {
  const root = path.join(await mkdtemp(path.join(os.tmpdir(), "seedspec-formats-")), "package");
  await cp(fixture, root, { recursive: true });
  return root;
}

async function edit(root, relativePath, change) {
  const target = path.join(root, relativePath);
  await writeFile(target, change(await readFile(target, "utf8")), "utf8");
}

function moduleStatus(record, id) {
  return record.moduleFormats.find((result) => result.id === id);
}

test("the built-in formats ship exactly one standard format per module type", async () => {
  const builtIn = await loadBuiltInFormats();
  const covered = builtIn.formats.flatMap(({ types }) => types);
  assert.deepEqual([...covered].sort(), [...TYPES].sort());
  const design = builtIn.formats.find(({ id }) => id === "dev.seedspec.design");
  assert.deepEqual(design.types, ["design"]);
});

test("every module in the fixture validates against its declared format", async () => {
  const record = await validatePackage(fixture);
  assert.deepEqual(
    record.moduleFormats.map(({ type, status }) => [type, status]),
    [
      ["intent", "valid"],
      ["policy", "valid"],
      ["skill", "valid"],
      ["behavior", "valid"],
      ["behavior", "valid"],
      ["evaluation", "valid"],
      ["reference", "valid"],
      ["implementation-profile", "valid"],
      ["design", "valid"]
    ]
  );
  assert.equal(moduleStatus(record, "short-edge-study-card-backs").format, "dev.seedspec.behavior/0.3");
  assert.match(formatModuleFormats(record.moduleFormats).join("\n"), /Module brand: dev\.seedspec\.design\/0\.1 — built-in, valid/u);
});

test("unknown formats and modules without a format stay readable", async () => {
  const root = await copyFixture();
  await edit(root, "SPEC.md", (source) => source.replace(
    "format: { id: dev.seedspec.reference, version: \"0.2\" }",
    "format: { id: com.example.notes, version: \"3\" }"
  ).replace(", format: { id: dev.seedspec.intent, version: \"0.2\" }", ""));
  const record = await validatePackage(root);
  assert.equal(moduleStatus(record, "printer-notes").status, "unknown");
  assert.equal(moduleStatus(record, "decisions").status, "unformatted");
  assert.match(
    formatModuleFormats(record.moduleFormats).join("\n"),
    /printer-notes: com\.example\.notes\/3 — unknown; read as Markdown/u
  );
});

test("behavior frontmatter has only author-facing fields", async () => {
  const root = await copyFixture();
  await edit(root, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.replace("strength: should", "strength: always")
  ));
  await assert.rejects(validatePackage(root), (error) => (
    error.code === "MODULE_FORMAT_INVALID"
    && error.details.some((detail) => detail.includes("strength"))
  ));

  for (const field of ["applicability: [long-text]", "guard: [no-shrunk-text]", "gate: [content]", "not-when: The list is empty."]) {
    const extra = await copyFixture();
    await edit(extra, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
      source.replace("strength: should", `strength: should\n${field}`)
    ));
    await assert.rejects(validatePackage(extra), { code: "MODULE_FORMAT_INVALID" }, field);
  }

  const older = await copyFixture();
  await edit(older, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.replace("format: dev.seedspec.behavior/0.3", "format: dev.seedspec.behavior/0.2")
  ));
  await edit(older, "SPEC.md", (source) => source.replace(
    "card-text-fits/BEHAVIOR.md, format: { id: dev.seedspec.behavior, version: \"0.3\" }",
    "card-text-fits/BEHAVIOR.md, format: { id: dev.seedspec.behavior, version: \"0.2\" }"
  ));
  await assert.rejects(validatePackage(older), { code: "UNKNOWN_SEEDSPEC_FORMAT" });

  const unset = await copyFixture();
  await edit(unset, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.replace("strength: should\n", "")
  ));
  assert.equal(moduleStatus(await validatePackage(unset), "card-text-fits").status, "valid");
});

test("behavior sections: Outcome and Recovery are required and Judge is opaque", async () => {
  const noRecovery = await copyFixture();
  await edit(noRecovery, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.replace("## Recovery", "## Fixing it")
  ));
  await assert.rejects(validatePackage(noRecovery), (error) => (
    error.details.includes("missing ## Recovery")
    && error.details.includes("unknown section ## Fixing it")
  ));

  const revisions = await copyFixture();
  await edit(revisions, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.replace("## Judge", "## Revisions\n\n- 0.2: first draft.\n\n## Judge")
  ));
  await assert.rejects(validatePackage(revisions), (error) => (
    error.details.includes("unknown section ## Revisions")
  ));

  const opaque = await copyFixture();
  await edit(opaque, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.replace("format: dev.seedspec.judge/0.3", "format: some.other.judge/9\n## Outcome\nanything: [goes")
  ));
  const record = await validatePackage(opaque);
  assert.equal(moduleStatus(record, "card-text-fits").status, "valid");
  assert.deepEqual(moduleStatus(record, "card-text-fits").warnings, []);

  const noJudge = await copyFixture();
  await edit(noJudge, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.slice(0, source.indexOf("## Judge")).replace("strength: should", "strength: must")
  ));
  const status = moduleStatus(await validatePackage(noJudge), "card-text-fits");
  assert.equal(status.status, "valid");
  assert.deepEqual(status.warnings, []);
});

test("Agent Skills cosmetic errors are lenient and a missing description is not", async () => {
  const root = await copyFixture();
  await edit(root, "context-modules/print-cards/SKILL.md", (source) => (
    source.replace("name: print-cards", "name: print-cards\ncolor: blue")
  ));
  const record = await validatePackage(root);
  assert.equal(moduleStatus(record, "print-cards").status, "lenient");

  const missing = await copyFixture();
  await edit(missing, "context-modules/print-cards/SKILL.md", (source) => (
    source.replace(/description: .*\n/u, "")
  ));
  await assert.rejects(validatePackage(missing), { code: "MODULE_FORMAT_INVALID" });
});

test("design tokens follow DTCG 2025.10 and drive the values table", async () => {
  const root = await copyFixture();
  const designPath = path.join(root, "context-modules/brand/DESIGN.md");
  const { table } = await updateDesignTable(designPath);
  assert.match(table, /^<!-- generated:start \(do not edit: regenerate from tokens\/\*\.tokens\.json\) -->\n/u);
  assert.match(table, /\| `color\.rule` \| color \| #b8422e \| `color\.accent` \| `cut-guide` border-top-color \|/u);
  assert.match(table, /\| `space\.card-padding` \| dimension \| 6px \| {2}\| `card` padding<br>distance: `card\.top` to `card-text\.top` \|/u);

  await edit(root, "context-modules/brand/tokens/light.tokens.json", (source) => source
    .replace("\"hex\": \"#b8422e\"", "\"hex\": \"#a8422e\"")
    .replace("0.722", "0.659"));
  await assert.rejects(validatePackage(root), (error) => (
    error.details.includes("values table: light color.accent differs")
    && error.details.includes("values table: light color.rule differs")
  ));
  assert.equal((await updateDesignTable(designPath, { write: true })).changed, true);
  assert.equal(moduleStatus(await validatePackage(root), "brand").status, "valid");
});

test("the values table is compared row by row, per mode, ignoring cell padding", async () => {
  const padded = await copyFixture();
  await edit(padded, "context-modules/brand/DESIGN.md", (source) => source
    .replace("| `color.ink` | color | #1a1c1e |  |", "|  `color.ink`  |  color  |  #1a1c1e  |  |")
    .replace("|---|---|---|---|---|", "| :--- | --- | --- | --- | --- |"));
  assert.equal(moduleStatus(await validatePackage(padded), "brand").status, "valid");

  const reordered = await copyFixture();
  await edit(reordered, "context-modules/brand/DESIGN.md", (source) => {
    const ink = source.match(/^\| `color\.ink`.*\n/mu)[0];
    return source.replace(ink, "").replace("<!-- generated:end -->", `${ink}<!-- generated:end -->`);
  });
  await assert.rejects(validatePackage(reordered), (error) => (
    error.details.includes("values table: rows are out of order")
  ));

  const twoModes = await copyFixture();
  const brand = path.join(twoModes, "context-modules/brand");
  await writeFile(
    path.join(brand, "tokens/dark.tokens.json"),
    (await readFile(path.join(brand, "tokens/light.tokens.json"), "utf8")).replace("\"hex\": \"#ffffff\"", "\"hex\": \"#000000\"").replace(/\[\s*1,\s*1,\s*1\s*\]/u, "[0, 0, 0]")
  );
  await edit(twoModes, "context-modules/brand/DESIGN.md", (source) => source.replace("modes: [light]", "modes: [light, dark]"));
  const designPath = path.join(brand, "DESIGN.md");
  const { table } = await updateDesignTable(designPath, { write: true });
  assert.match(table, /\*\*light\*\*[\s\S]*\| `color\.paper` \| color \| #ffffff[\s\S]*\*\*dark\*\*[\s\S]*\| `color\.paper` \| color \| #000000/u);
  assert.equal(moduleStatus(await validatePackage(twoModes), "brand").status, "valid");

  await edit(twoModes, "context-modules/brand/DESIGN.md", (source) => {
    const dark = source.indexOf("**dark**");
    return source.slice(0, dark) + source.slice(dark).replace("#000000", "#ffffff");
  });
  await assert.rejects(validatePackage(twoModes), (error) => (
    error.details.includes("values table: dark color.paper differs")
    && !error.details.some((detail) => detail.startsWith("values table: light"))
  ));
});

test("design tokens reject broken aliases, bad bindings, and mismatched colours", async () => {
  const alias = await copyFixture();
  await edit(alias, "context-modules/brand/tokens/light.tokens.json", (source) => (
    source.replace("\"{color.accent}\"", "\"{color.missing}\"")
  ));
  await assert.rejects(validatePackage(alias), (error) => (
    error.details.some((detail) => detail.includes("unresolvable alias {color.missing}"))
  ));

  const binding = await copyFixture();
  await edit(binding, "context-modules/brand/tokens/light.tokens.json", (source) => (
    source.replace("\"css\": \"border-top-color\"", "\"style\": \"border-top-color\"")
  ));
  await assert.rejects(validatePackage(binding), (error) => (
    error.details.some((detail) => detail.includes("color.rule: part binding without css"))
  ));

  const colour = await copyFixture();
  await edit(colour, "context-modules/brand/tokens/light.tokens.json", (source) => (
    source.replace("\"hex\": \"#b8422e\"", "\"hex\": \"#00422e\"")
  ));
  await assert.rejects(validatePackage(colour), (error) => (
    error.details.some((detail) => detail.includes("color.accent: hex and components disagree"))
  ));

  const missing = await copyFixture();
  await edit(missing, "context-modules/brand/DESIGN.md", (source) => (
    source.replace("modes: [light]", "modes: [light, dark]")
  ));
  await assert.rejects(validatePackage(missing), (error) => (
    error.details.some((detail) => detail.includes("tokens/dark.tokens.json: missing"))
  ));
});

test("a format may only be declared for the types it lists", async () => {
  const root = await copyFixture();
  await edit(root, "SPEC.md", (source) => source.replace(
    "format: { id: dev.seedspec.intent, version: \"0.2\" }",
    "format: { id: dev.seedspec.policy, version: \"0.3\" }"
  ));
  await assert.rejects(validatePackage(root), { code: "MODULE_FORMAT_TYPE_MISMATCH" });

  const alias = await copyFixture();
  await edit(alias, "SPEC.md", (source) => source.replace(
    "type: design, description: Card colours",
    "type: reference, description: Card colours"
  ));
  await assert.rejects(validatePackage(alias), { code: "MODULE_FORMAT_TYPE_MISMATCH" });
});

const formatFixture = fileURLToPath(
  new URL("../../protocol/conformance/fixtures/format-schemas/", import.meta.url)
);

async function copyFormatFixture() {
  const root = path.join(await mkdtemp(path.join(os.tmpdir(), "seedspec-format-schemas-")), "package");
  await cp(formatFixture, root, { recursive: true });
  return root;
}

test("a self-declared format validates offline against its bundled schema", async () => {
  const record = await validatePackage(formatFixture);
  const checklist = moduleStatus(record, "label-checklist");
  assert.equal(checklist.status, "self-declared");
  assert.deepEqual(checklist.schemas.map(({ source, name }) => [source, name]), [
    ["package", "formats/checklist.schema.json"]
  ]);
  assert.match(
    formatModuleFormats(record.moduleFormats).join("\n"),
    /label-checklist: com\.example\.checklist\/1 — self-declared \(unverified\)/u
  );

  const invalid = await copyFormatFixture();
  await edit(invalid, "context-modules/checklist/CHECKLIST.md", (source) => (
    source.replace("name: label-checklist", "name: label-checklist\nowner: me")
  ));
  await assert.rejects(validatePackage(invalid), { code: "MODULE_FORMAT_INVALID" });
});

test("built-in formats cannot be overridden and pinned digests must match", async () => {
  const pinned = await copyFormatFixture();
  await edit(pinned, "SPEC.md", (source) => source.replace(/digest: "sha256:[a-f0-9]+"/u, `digest: "sha256:${"1".repeat(64)}"`));
  await assert.rejects(validatePackage(pinned), { code: "FORMAT_DIGEST_MISMATCH" });

  const unknown = await copyFormatFixture();
  await edit(unknown, "SPEC.md", (source) => source.replace("      path: formats/checklist.schema.json\n", ""));
  await assert.rejects(validatePackage(unknown), (error) => (
    error.code === "FORMAT_DIGEST_MISMATCH"
    && error.details[0].includes("needs a schema at format.path")
  ));

  const builtInDigest = await copyFormatFixture();
  await edit(builtInDigest, "SPEC.md", (source) => source.replace(
    "      version: \"0.3\"\n",
    `      version: "0.3"\n      digest: "sha256:${"3".repeat(64)}"\n`
  ));
  await assert.rejects(validatePackage(builtInDigest), (error) => (
    error.code === "FORMAT_DIGEST_MISMATCH"
    && error.details[0].includes("pinned by id and version")
  ));

  const override = await copyFormatFixture();
  await writeFile(
    path.join(override, "formats/behavior.schema.json"),
    JSON.stringify({ type: "object" })
  );
  await edit(override, "SPEC.md", (source) => source.replace(
    "      version: \"0.3\"\n",
    "      version: \"0.3\"\n      path: formats/behavior.schema.json\n"
  ));
  await assert.rejects(validatePackage(override), { code: "FORMAT_SCHEMA_MISMATCH" });
});

test("the lock records bundled format schemas only and verify-lock catches a changed one", async () => {
  const root = await copyFormatFixture();
  const lock = await createLock([root]);
  assert.match(lock.protocol_release, /\S/u);
  assert.deepEqual(
    lock.packages[0].format_schemas.map(({ module, role, source }) => [module, role, source]),
    [["label-checklist", "schema", "package"]]
  );
  assert.equal((await verifyLock(lock)).status, "pass");

  await writeFile(
    path.join(root, "formats/checklist.schema.json"),
    `${await readFile(path.join(root, "formats/checklist.schema.json"), "utf8")}\n`
  );
  await edit(root, "SPEC.md", (source) => source.replace(/ {6}digest: "sha256:[a-f0-9]+"\n/u, ""));
  const report = await verifyLock(lock);
  assert.equal(report.status, "fail");
  assert.match(report.results[0].mismatches.join("\n"), /format schema label-checklist com\.example\.checklist\/1 schema: locked/u);
});

async function readUpstreamSchema(name) {
  return JSON.parse(await readFile(new URL(`./upstream/${name}`, import.meta.url), "utf8"));
}

async function filesNamed(directory, matches, found = []) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) await filesNamed(target, matches, found);
    else if (matches(entry.name)) found.push(target);
  }
  return found;
}

const fixtureRoot = fileURLToPath(new URL("../../protocol/conformance/fixtures/", import.meta.url));

test("dev.seedspec.skill fixtures are also valid Agent Skills 1", async () => {
  const validate = compileConfigurationSchema(await readUpstreamSchema("agentskills-1.schema.json"));
  const skills = await filesNamed(fixtureRoot, (name) => name === "SKILL.md");
  assert.ok(skills.length > 0);
  for (const file of skills) {
    const { frontmatter } = parseSpecSource(await readFile(file, "utf8"), file);
    assert.ok(validate(frontmatter), `${file}: ${JSON.stringify(validate.errors)}`);
  }
});

test("dev.seedspec.design token fixtures are also valid DTCG 2025.10", async () => {
  const validate = compileConfigurationSchema(await readUpstreamSchema("dtcg-2025.10.schema.json"));
  const tokenFiles = await filesNamed(fixtureRoot, (name) => name.endsWith(".tokens.json"));
  assert.ok(tokenFiles.length > 0);
  for (const file of tokenFiles) {
    assert.ok(validate(JSON.parse(await readFile(file, "utf8"))), `${file}: ${JSON.stringify(validate.errors)}`);
  }
});

test("the Agent Skills id is an alias validated against the SeedSpec profile, with a warning", async () => {
  const root = await copyFixture();
  await edit(root, "SPEC.md", (source) => source
    .replace("{ id: dev.seedspec.skill, version: \"1\" }", "{ id: io.agentskills.skill, version: \"1\" }"));
  const record = await validatePackage(root);
  const skill = moduleStatus(record, "print-cards");
  assert.equal(skill.status, "valid");
  assert.equal(skill.format, "io.agentskills.skill/1");
  assert.match(skill.warnings.join("\n"), /declare dev\.seedspec\.skill\/1/u);

  const tokens = await copyFixture();
  await edit(tokens, "SPEC.md", (source) => source
    .replace("{ id: dev.seedspec.design, version: \"0.1\" }", "{ id: org.w3c.design-tokens, version: \"2025.10\" }"));
  assert.equal(moduleStatus(await validatePackage(tokens), "brand").status, "unknown");

  const loose = await copyFixture();
  await edit(loose, "SPEC.md", (source) => source.replace(
    "{ id: dev.seedspec.skill, version: \"1\" }",
    "{ id: io.agentskills.skill, version: \"1\" }"
  ));
  await edit(loose, "context-modules/print-cards/SKILL.md", (source) => (
    source.replace("name: print-cards", "name: Print-Cards")
  ));
  const lenient = moduleStatus(await validatePackage(loose), "print-cards");
  assert.equal(lenient.status, "lenient");
  assert.match(lenient.warnings.join("\n"), /name/u);
});

const ownerVendor = fileURLToPath(
  new URL("../../protocol/conformance/fixtures/owner-vendor/", import.meta.url)
);

async function copyOwnerVendor() {
  const root = path.join(await mkdtemp(path.join(os.tmpdir(), "seedspec-owner-vendor-")), "package");
  await cp(ownerVendor, root, { recursive: true });
  return root;
}

test("intent overrides name modules of directly bundled packages", async () => {
  const record = await validatePackage(ownerVendor);
  assert.deepEqual(moduleStatus(record, "decisions").overrides, [{
    module: "print-kit/bleed-margins",
    reason: "Cards are cut by hand from plain A4, so pages have no bleed."
  }]);

  const unknownPackage = await copyOwnerVendor();
  await edit(unknownPackage, "context-modules/decisions/INTENT.md", (source) => (
    source.replace("module: print-kit/bleed-margins", "module: other-kit/bleed-margins")
  ));
  await assert.rejects(validatePackage(unknownPackage), (error) => (
    error.code === "INVALID_CROSS_REFERENCE"
    && error.details.includes("no directly bundled package other-kit")
  ));

  const noReason = await copyOwnerVendor();
  await edit(noReason, "context-modules/decisions/INTENT.md", (source) => (
    source.replace(/ {4}reason: .*\n/u, "")
  ));
  await assert.rejects(validatePackage(noReason), { code: "MODULE_FORMAT_INVALID" });
});

const DECLARED_INTENT = '    path: context-modules/decisions/INTENT.md\n    format: { id: dev.seedspec.intent, version: "0.2" }\n';
const INTENT_FIX = 'format: { id: dev.seedspec.intent, version: "0.2" } to its context_modules entry and format: dev.seedspec.intent/0.2 to its frontmatter';

async function ownerVendorWithoutIntentFormat({ type = "intent" } = {}) {
  const root = await copyOwnerVendor();
  await edit(root, "SPEC.md", (source) => (
    source
      .replace(DECLARED_INTENT, "    path: context-modules/decisions/INTENT.md\n")
      .replace("  - id: decisions\n    type: intent\n", `  - id: decisions\n    type: ${type}\n`)
  ));
  await edit(root, "context-modules/decisions/INTENT.md", (source) => source.replace("format: dev.seedspec.intent/0.2\n", ""));
  return root;
}

test("overrides in an intent module that declares no format are an error", async () => {
  await assert.rejects(validatePackage(await ownerVendorWithoutIntentFormat()), (error) => {
    assert.equal(error.code, "OVERRIDES_WITHOUT_INTENT_FORMAT");
    assert.equal(
      error.message,
      "Context module decisions lists overrides that would not apply: only an intent module that declares dev.seedspec.intent can override a bundled module"
    );
    assert.deepEqual(error.details, ["decisions declares no format", `add ${INTENT_FIX}`]);
    return true;
  });
});

test("overrides in a module of another type are an error", async () => {
  await assert.rejects(validatePackage(await ownerVendorWithoutIntentFormat({ type: "reference" })), (error) => (
    error.code === "OVERRIDES_WITHOUT_INTENT_FORMAT"
    && error.details[0] === "decisions is type reference"
    && error.details[1] === 'move the overrides to an intent module with format: { id: dev.seedspec.intent, version: "0.2" } in its context_modules entry and format: dev.seedspec.intent/0.2 in its frontmatter'
  ));
});

test("overrides in an intent module with a format other than dev.seedspec.intent are an error", async () => {
  const root = await ownerVendorWithoutIntentFormat();
  await edit(root, "SPEC.md", (source) => source.replace(
    "    path: context-modules/decisions/INTENT.md\n",
    "    path: context-modules/decisions/INTENT.md\n    format: { id: org.example.decisions, version: \"1\" }\n"
  ));
  await assert.rejects(validatePackage(root), (error) => (
    error.code === "OVERRIDES_WITHOUT_INTENT_FORMAT"
    && error.details[0] === "decisions declares org.example.decisions/1, not dev.seedspec.intent"
  ));
});

test("an inline module's overrides frontmatter needs the intent format too", async () => {
  const source = (format) => `---
id: inline-owner
name: Inline owner
version: "1.0.0"
target_protocol: "${format === null ? "0.5" : "0.6"}"
context_modules:
  - id: decisions
    type: ${format === null ? "reference" : "intent"}
    description: Owner decisions.
    inline: |
      ---
      name: decisions
      description: Owner decisions.
      overrides:
        - module: print-kit/bleed-margins
          reason: Cards are cut by hand.
      ---
      Cards have no bleed.
---
# Inline owner

Print cards.
`;
  await assert.rejects(validateSpecSource(source("none")), { code: "OVERRIDES_WITHOUT_INTENT_FORMAT" });
  const legacy = await validateSpecSource(source(null));
  assert.equal(legacy.manifest.target_protocol, "0.5");
});

test("a declared intent format keeps its overrides", async () => {
  const record = await validatePackage(ownerVendor);
  assert.equal(moduleStatus(record, "decisions").status, "valid");
  assert.equal(moduleStatus(record, "decisions").overrides.length, 1);
});

test("modules without overrides are unaffected, formatted or not", async () => {
  const root = await ownerVendorWithoutIntentFormat();
  await edit(root, "context-modules/decisions/INTENT.md", (source) => source.replace(/overrides:\n(?: {2}.*\n)+/u, ""));
  assert.equal(moduleStatus(await validatePackage(root), "decisions").status, "unformatted");

  const unparsed = await ownerVendorWithoutIntentFormat();
  await edit(unparsed, "context-modules/decisions/INTENT.md", (source) => source.replace(/\n---\n# Decisions/u, "\n# Decisions"));
  assert.equal(moduleStatus(await validatePackage(unparsed), "decisions").status, "unformatted");
});
