import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  formatModuleFormats,
  loadModuleFormatRegistry,
  updateDesignTable,
  validatePackage
} from "../src/index.js";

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
  "design"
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

test("the format registry lists a format for every module type", async () => {
  const registry = await loadModuleFormatRegistry();
  const covered = new Set(registry.formats.flatMap(({ types }) => types));
  assert.deepEqual(TYPES.filter((type) => !covered.has(type)), []);
  const design = registry.formats.find(({ id }) => id === "org.w3c.design-tokens");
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
  assert.equal(moduleStatus(record, "short-edge-study-card-backs").format, "seedspec.behavior/0.2");
  assert.match(formatModuleFormats(record.moduleFormats).join("\n"), /Module brand: org\.w3c\.design-tokens\/2025\.10 \(valid\)/u);
});

test("unregistered formats and modules without a format stay readable", async () => {
  const root = await copyFixture();
  await edit(root, "SPEC.md", (source) => source.replace(
    "format: { id: seedspec.reference, version: \"0.2\" }",
    "format: { id: com.example.notes, version: \"3\" }"
  ).replace(", format: { id: seedspec.intent, version: \"0.2\" }", ""));
  const record = await validatePackage(root);
  assert.equal(moduleStatus(record, "printer-notes").status, "unregistered");
  assert.equal(moduleStatus(record, "decisions").status, "unformatted");
  assert.match(
    formatModuleFormats(record.moduleFormats).join("\n"),
    /printer-notes: com\.example\.notes\/3 \(unregistered; read as Markdown\)/u
  );
});

test("behavior strength, applicability, and guard are validated", async () => {
  const root = await copyFixture();
  await edit(root, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.replace("strength: should", "strength: always")
  ));
  await assert.rejects(validatePackage(root), (error) => (
    error.code === "MODULE_FORMAT_INVALID"
    && error.details.some((detail) => detail.includes("strength"))
  ));

  const unknownFact = await copyFixture();
  await edit(unknownFact, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.replace("applicability: [long-text]", "applicability: [long-text]\nguard: [no-shrunk-text]")
  ));
  await assert.rejects(validatePackage(unknownFact), (error) => (
    error.details.includes("guard names no-shrunk-text, which is not a judge fact")
  ));

  const noJudge = await copyFixture();
  await edit(noJudge, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.slice(0, source.indexOf("## Judge"))
  ));
  await assert.rejects(validatePackage(noJudge), (error) => (
    error.details.includes("applicability and guard name judge facts, so they need a judge block")
  ));

  const older = await copyFixture();
  await edit(older, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.replace("format: seedspec.behavior/0.3", "format: seedspec.behavior/0.2")
  ));
  await edit(older, "SPEC.md", (source) => source.replace(
    "card-text-fits/BEHAVIOR.md, format: { id: seedspec.behavior, version: \"0.3\" }",
    "card-text-fits/BEHAVIOR.md, format: { id: seedspec.behavior, version: \"0.2\" }"
  ));
  await assert.rejects(validatePackage(older), { code: "MODULE_FORMAT_INVALID" });

  const may = await copyFixture();
  await edit(may, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.replace("strength: should", "strength: may")
  ));
  assert.match(
    moduleStatus(await validatePackage(may), "card-text-fits").warnings.join("\n"),
    /never judged/u
  );
});

test("a behavior judge block must name its behavior and keep targets out of feedback", async () => {
  const root = await copyFixture();
  await edit(root, "context-modules/card-text-fits/BEHAVIOR.md", (source) => source.replace(
    "what is wrong is that some text crosses its card edge.",
    "text should stay inside the card."
  ));
  await assert.rejects(validatePackage(root), (error) => (
    error.details.some((detail) => detail.includes("states a target"))
  ));

  const renamed = await copyFixture();
  await edit(renamed, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.replace("behavior: card-text-fits", "behavior: other-behavior")
  ));
  await assert.rejects(validatePackage(renamed), (error) => (
    error.details.some((detail) => detail.includes("judge behavior must equal"))
  ));
});

test("a behavior without a judge block is valid with a warning", async () => {
  const root = await copyFixture();
  await edit(root, "context-modules/card-text-fits/BEHAVIOR.md", (source) => (
    source.slice(0, source.indexOf("## Judge"))
      .replace("strength: should", "strength: must")
      .replace("applicability: [long-text]\n", "")
  ));
  const record = await validatePackage(root);
  const status = moduleStatus(record, "card-text-fits");
  assert.equal(status.status, "valid");
  assert.match(status.warnings.join("\n"), /without a judge block/u);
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
    error.details.includes("values table: color.accent value differs")
    && error.details.includes("values table: color.rule value differs")
  ));
  assert.equal((await updateDesignTable(designPath, { write: true })).changed, true);
  assert.equal(moduleStatus(await validatePackage(root), "brand").status, "valid");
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
    "format: { id: seedspec.intent, version: \"0.2\" }",
    "format: { id: seedspec.policy, version: \"0.3\" }"
  ));
  await assert.rejects(validatePackage(root), { code: "MODULE_FORMAT_TYPE_MISMATCH" });

  const alias = await copyFixture();
  await edit(alias, "SPEC.md", (source) => source.replace(
    "type: design, description: Card colours",
    "type: reference, description: Card colours"
  ));
  await assert.rejects(validatePackage(alias), { code: "MODULE_FORMAT_TYPE_MISMATCH" });
});
