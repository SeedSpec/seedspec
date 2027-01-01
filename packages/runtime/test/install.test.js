import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { collectModules, moduleTypeFromWord, planSkills } from "../src/index.js";

async function packageRecord(t, modules, files = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-skill-plan-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [relativePath, content] of Object.entries(files)) {
    const file = path.join(root, ...relativePath.split("/"));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  return {
    root,
    digest: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
    manifest: { id: "plan-example", name: "Plan example", version: "1.0.0", context_modules: modules },
    moduleFormats: []
  };
}

test("lenient skills are normalized instead of refused", async (t) => {
  const record = await packageRecord(t, [{
    id: "print-cards",
    type: "skill",
    description: "Print the cards.",
    path: "context-modules/SKILL.md"
  }], {
    "context-modules/SKILL.md": "---\nname: Print-Cards\ndescription: Use when printing cards.\nmetadata:\n  pages: 2\n---\n# Print cards\n",
    "context-modules/notes.md": "# Not part of the skill\n"
  });
  const [skill] = (await planSkills(record, { refs: ["print-cards"] })).skills;
  assert.equal(skill.name, "print-cards");
  assert.deepEqual(skill.files.map((file) => file.relativePath), ["SKILL.md"]);
  assert.match(skill.files[0].content.toString("utf8"), /^---\nname: print-cards\ndescription: Use when printing cards\.\nmetadata:\n {2}pages: "2"\n---\n\n# Print cards\n$/u);
  assert.deepEqual(skill.notes, [
    "SKILL.md is not in its own folder; it was copied without the files beside it",
    "name \"Print-Cards\" normalized to print-cards",
    "metadata values converted to strings"
  ]);
});

test("a skill with valid frontmatter is copied byte for byte with the files beside it", async (t) => {
  const text = "---\nname: render-check\ndescription: Use after writing the PDF.\n---\n# Render check\n";
  const record = await packageRecord(t, [{
    id: "render-check",
    type: "skill",
    description: "Render check.",
    path: "context-modules/render-check/SKILL.md"
  }], {
    "context-modules/render-check/SKILL.md": text,
    "context-modules/render-check/scripts/check.sh": "#!/bin/sh\n"
  });
  const [skill] = (await planSkills(record, { refs: ["render-check"] })).skills;
  assert.equal(skill.files[0].content.toString("utf8"), text);
  assert.deepEqual(skill.files.map((file) => file.relativePath), ["SKILL.md", "scripts/check.sh"]);
  assert.match(skill.digest, /^sha256:[0-9a-f]{64}$/u);
});

test("only skill modules plan; other types, unknown refs, and owner overrides are refused", async (t) => {
  const owner = await packageRecord(t, [
    { id: "tone", type: "behavior", description: "Tone.", inline: "# Tone\n" },
    { id: "tips", type: "skill", description: "Use for tips.", inline: "# Tips\n" }
  ]);
  owner.moduleFormats = [{ id: "decisions", overrides: [{ module: "print-kit/bleed", reason: "Cut by hand." }] }];
  const vendor = await packageRecord(t, [
    { id: "bleed", type: "skill", description: "Use for bleed.", inline: "# Bleed\n" },
    { id: "pdf", type: "skill", description: "Use for PDFs.", inline: "---\nname: pdf\ndescription: Use for PDFs.\n---\n# PDF\n" }
  ]);
  vendor.manifest.id = "print-kit";
  owner.bundledPackages = [{ declaration: { id: "print-kit" }, record: vendor }];

  await assert.rejects(planSkills(owner, { refs: ["tone", "nope", "print-kit/bleed"] }), (error) => {
    assert.equal(error.code, "SKILL_REFUSED");
    assert.deepEqual(error.details, [
      "tone is a behavior module; only skill modules install as skills (read it with seedspec module show)",
      "nope is not a context module of plan-example (list them with seedspec skill list <package>)",
      "print-kit/bleed is overridden by the owner: Cut by hand."
    ]);
    return true;
  });
  const all = await planSkills(owner, { refs: null });
  assert.deepEqual(all.skills.map(({ name, ref }) => [name, ref]), [["tips", "tips"], ["print-kit-pdf", "print-kit/pdf"]]);
  assert.deepEqual(all.skipped, [{ ref: "print-kit/bleed", reason: "print-kit/bleed is overridden by the owner: Cut by hand." }]);
  assert.deepEqual(all.bundled, ["print-kit"]);
});

test("two modules that produce the same skill name are refused", async (t) => {
  const record = await packageRecord(t, [
    { id: "tone", type: "skill", description: "Tone.", inline: "---\nname: tone\ndescription: Tone.\n---\n# Tone\n" },
    { id: "tone.v2", type: "skill", description: "Tone skill.", inline: "---\nname: tone\ndescription: Tone.\n---\n# Tone\n" }
  ]);
  await assert.rejects(planSkills(record, { refs: null }), { code: "SKILL_NAME_COLLISION" });
});

test("invalid optional skill fields are dropped, not fatal", async (t) => {
  const record = await packageRecord(t, [{
    id: "loud",
    type: "skill",
    description: "Loud.",
    inline: "---\nname: Loud\ndescription: Loud.\ncompatibility: \"\"\n---\n# Loud\n"
  }]);
  const [skill] = (await planSkills(record, { refs: ["loud"] })).skills;
  assert.equal(skill.name, "loud");
  assert.ok(skill.notes.includes("compatibility dropped: it must be 1-500 characters"));
});

test("collectModules names bundled modules by their package chain and marks disabled optional packages", async (t) => {
  const root = await packageRecord(t, [{ id: "a", type: "reference", description: "A.", inline: "# A\n" }]);
  const child = await packageRecord(t, [{ id: "b", type: "behavior", description: "B.", inline: "# B\n" }]);
  child.manifest.id = "kit";
  const grandchild = await packageRecord(t, [{ id: "c", type: "skill", description: "C.", inline: "# C\n" }]);
  grandchild.manifest.id = "deep";
  child.bundledPackages = [{ declaration: { id: "deep", optional: true }, record: grandchild }];
  root.bundledPackages = [{ declaration: { id: "kit" }, record: child }];
  assert.deepEqual(collectModules(root).map(({ ref, package: vendor, optional_disabled: off }) => [ref, vendor, off]), [
    ["a", null, false],
    ["kit/b", "kit", false],
    ["kit/deep/c", "deep", true]
  ]);
  assert.equal(collectModules(root, { optionalPackages: ["deep"] })[2].optional_disabled, false);
});

test("module type words are a fixed set", () => {
  assert.equal(moduleTypeFromWord("Behaviors"), "behavior");
  assert.equal(moduleTypeFromWord("policies"), "policy");
  assert.equal(moduleTypeFromWord("profile"), "implementation-profile");
  assert.throws(() => moduleTypeFromWord("checks"), { code: "UNKNOWN_MODULE_TYPE" });
});
