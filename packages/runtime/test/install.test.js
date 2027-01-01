import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { normalizeInstallTypes, planInstall } from "../src/index.js";

const table = [
  "<!-- generated:start (do not edit: regenerate from tokens/*.tokens.json) -->",
  "| Token | Type | Value | Alias of | Applies to |",
  "|---|---|---|---|---|",
  "| `color.accent` | color | #b8422e |  | card-number background-color |",
  "| `color.badge` | color | #b8422e | `color.accent` |  |",
  "<!-- generated:end -->"
].join("\n");

const design = `---
name: brand
description: Card colours for the study cards.
format: dev.seedspec.design/0.1
modes: [light, dark]
source: tokens/
---
# Brand

## Colors

The accent marks the card number.

${table}
`;

const lightTokens = JSON.stringify({
  color: {
    $type: "color",
    accent: {
      $value: { colorSpace: "srgb", components: [0.7215, 0.2588, 0.1803], hex: "#b8422e" },
      $extensions: { "dev.seedspec.binding": [{ part: "card-number", css: "background-color" }] }
    },
    badge: { $value: "{color.accent}" }
  }
});

async function packageRecord(t, modules, files) {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-install-plan-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [relativePath, content] of Object.entries(files)) {
    const file = path.join(root, ...relativePath.split("/"));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  return {
    root,
    digest: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
    manifest: { id: "plan-example", name: "Plan example", version: "1.0.0", context_modules: modules }
  };
}

const brand = {
  id: "brand",
  type: "design",
  description: "Card colours and spacing.",
  path: "context-modules/brand/DESIGN.md",
  format: { id: "dev.seedspec.design", version: "0.1" }
};

test("design modules become a design-<name> theme skill with the table and every token file", async (t) => {
  const record = await packageRecord(t, [brand], {
    "context-modules/brand/DESIGN.md": design,
    "context-modules/brand/tokens/light.tokens.json": lightTokens,
    "context-modules/brand/tokens/dark.tokens.json": lightTokens
  });
  const plan = await planInstall(record);
  assert.deepEqual(plan.skipped, []);
  const [skill] = plan.skills;
  assert.equal(skill.name, "design-brand");
  assert.equal(skill.type, "design");
  assert.deepEqual(
    skill.files.map((file) => file.relativePath),
    ["SKILL.md", "tokens/dark.tokens.json", "tokens/light.tokens.json"]
  );
  assert.equal(skill.files[2].content.toString("utf8"), lightTokens);
  const markdown = skill.files[0].content.toString("utf8");
  assert.match(markdown, /^---\nname: design-brand\ndescription: Card colours for the study cards\. Use before writing or changing styles, themes, or UI\.\n/u);
  assert.match(markdown, /seedspec-type: design/u);
  assert.match(markdown, /# Brand design values/u);
  assert.match(markdown, /Compile these values into the project's theme/u);
  assert.match(markdown, /The token files under this skill are the source values/u);
  assert.ok(markdown.includes(`## Colors\n\nThe accent marks the card number.\n\n${table}\n`));
  assert.match(skill.digest, /^sha256:[0-9a-f]{64}$/u);
});

test("behaviors keep their own words, never the Judge section, and warn when they are must", async (t) => {
  const record = await packageRecord(t, [{
    id: "score-sheet",
    type: "behavior",
    description: "Use when engraving the score.",
    inline: "# Score sheet\n\n## Outcome\n\n- The clef on every staff matches the instrument.\n\n## Recovery\n\n"
      + "Change only the wrong clefs.\n\n## Judge\n\nThe decision model reads each staff crop.\n"
  }, {
    id: "tidy",
    type: "behavior",
    description: "Use when naming files.",
    inline: "---\nname: tidy\ndescription: Use when naming files.\nformat: dev.seedspec.behavior/0.3\nstrength: may\n---\n"
      + "# Tidy\n\n## Outcome\n\n- File names are lowercase.\n\n## Recovery\n\nRename only the others.\n"
  }], {});
  const plan = await planInstall(record);
  assert.deepEqual(plan.skipped, []);
  const markdown = plan.skills[0].files[0].content.toString("utf8");
  assert.match(markdown, /- The clef on every staff matches the instrument\./u);
  assert.doesNotMatch(markdown, /## Judge|decision model reads/u);
  assert.deepEqual(plan.warnings, [
    "score-sheet is a must behavior: the bridge cannot judge it, so nothing checks it after delivery"
  ]);
  assert.match(plan.skills[1].files[0].content.toString("utf8"), /\*\*Strength:\*\* may\./u);
});

test("a behavior without Outcome and Recovery keeps its body but drops the Judge section", async (t) => {
  const record = await packageRecord(t, [{
    id: "raw-rules",
    type: "behavior",
    description: "Raw rules.",
    inline: "# Raw rules\n\nKeep it short.\n\n## Judge\n\n```judge\nfacts: []\n```\n\n## Notes\n\nNo jargon.\n"
  }], {});
  const [skill] = (await planInstall(record)).skills;
  const markdown = skill.files[0].content.toString("utf8");
  assert.match(markdown, /## What must be true\n\nKeep it short\.\n\n## Notes\n\nNo jargon\.\n\n## Before you deliver/u);
  assert.doesNotMatch(markdown, /judge|## If something is wrong/iu);
});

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
  const [skill] = (await planInstall(record)).skills;
  assert.equal(skill.name, "print-cards");
  assert.deepEqual(skill.files.map((file) => file.relativePath), ["SKILL.md"]);
  assert.match(skill.files[0].content.toString("utf8"), /^---\nname: print-cards\ndescription: Use when printing cards\.\nmetadata:\n {2}pages: "2"\n---\n\n# Print cards\n$/u);
  assert.deepEqual(skill.notes, [
    "SKILL.md is not in its own folder; it was copied without the files beside it",
    "name \"Print-Cards\" normalized to print-cards",
    "metadata values converted to strings"
  ]);
});

test("bundled packages install with their id as a prefix; optional ones only when enabled", async (t) => {
  const owner = await packageRecord(t, [], {});
  const vendor = await packageRecord(t, [{
    id: "bleed",
    type: "behavior",
    description: "Every page keeps a bleed.",
    inline: "# Bleed\n\n## Outcome\n\n- Every page has a 3 mm bleed.\n\n## Recovery\n\nAdd only the bleed.\n"
  }], {});
  vendor.manifest.id = "print-kit";
  vendor.manifest.name = "Print kit";
  const extras = await packageRecord(t, [{ id: "glossary", type: "reference", description: "Terms.", inline: "# Glossary\n" }], {});
  extras.manifest.id = "extras";
  owner.bundledPackages = [
    { declaration: { id: "print-kit" }, record: vendor },
    { declaration: { id: "extras", optional: true }, record: extras }
  ];
  const plan = await planInstall(owner);
  assert.deepEqual(plan.skills.map(({ name, package: vendorId }) => [name, vendorId]), [["print-kit-bleed", "print-kit"]]);
  assert.deepEqual(plan.bundled.map(({ id }) => id), ["print-kit"]);
  assert.deepEqual(plan.skipped.map(({ package: id, type }) => [id, type]), [["extras", "bundled-package"]]);
  assert.match(plan.skills[0].files[0].content.toString("utf8"), /> From Print kit \(print-kit@1\.0\.0\), a package bundled in Plan example\./u);

  const enabled = await planInstall(owner, { optionalPackages: ["extras"] });
  assert.deepEqual(enabled.skills.map(({ name }) => name), ["print-kit-bleed", "extras-glossary"]);
});

test("owner intent becomes a decisions skill and its overrides skip vendor modules", async (t) => {
  const owner = await packageRecord(t, [{
    id: "decisions",
    type: "intent",
    description: "Owner decisions.",
    inline: "---\nname: decisions\ndescription: Owner decisions.\nformat: dev.seedspec.intent/0.2\noverrides:\n"
      + "  - module: print-kit/bleed\n    reason: Cards are cut by hand, so there is no bleed.\n"
      + "  - module: print-kit/missing\n    reason: Not shipped.\n---\n# Decisions\n\n- Cards are cut by hand.\n"
  }, {
    id: "voice",
    type: "intent",
    description: "Voice decisions.",
    inline: "# Voice\n\n## Words\n\nPlain words only.\n"
  }], {});
  const vendor = await packageRecord(t, [
    { id: "bleed", type: "behavior", description: "Keep a bleed.", inline: "# Bleed\n\n## Outcome\n\n- 3 mm bleed.\n\n## Recovery\n\nAdd only the bleed.\n" },
    { id: "paper", type: "reference", description: "Use when choosing paper.", inline: "# Paper\n" },
    { id: "house", type: "intent", description: "Vendor intent.", inline: "# House\n" }
  ], {});
  vendor.manifest.id = "print-kit";
  vendor.manifest.name = "Print kit";
  owner.bundledPackages = [{ declaration: { id: "print-kit" }, record: vendor }];

  const plan = await planInstall(owner);
  assert.deepEqual(plan.skills.map(({ name }) => name), ["plan-example-decisions", "print-kit-paper"]);
  const decisions = plan.skills[0].files[0].content.toString("utf8");
  assert.match(decisions, /^---\nname: plan-example-decisions\ndescription: The owner's decisions for Plan example\. Read before using any other skill/u);
  assert.match(decisions, /## Decisions\n\n- Cards are cut by hand\.\n\n## Voice\n\n### Words\n\nPlain words only\./u);
  assert.match(decisions, /## Vendor rules the owner overrides\n\n- `print-kit\/bleed`: Cards are cut by hand, so there is no bleed\./u);
  assert.match(plan.skills[1].files[0].content.toString("utf8"), /The owner's decisions in the `plan-example-decisions` skill/u);
  assert.deepEqual(plan.skipped.find(({ module }) => module === "bleed"), {
    module: "bleed",
    type: "behavior",
    package: "print-kit",
    overridden: true,
    reason: "overridden by the owner: Cards are cut by hand, so there is no bleed."
  });
  assert.match(plan.skipped.find(({ module }) => module === "house").reason, /owner's decisions take precedence/u);
  assert.ok(plan.warnings.includes("the owner overrides print-kit/missing, but no installed bundled package has that module"));
});

test("two modules that produce the same skill name are refused", async (t) => {
  const record = await packageRecord(t, [
    { id: "tone", type: "reference", description: "Tone notes.", inline: "# Tone\n" },
    { id: "tone.v2", type: "skill", description: "Tone skill.", inline: "---\nname: tone\ndescription: Tone.\n---\n# Tone\n" }
  ], {});
  await assert.rejects(planInstall(record), { code: "SKILL_NAME_COLLISION" });
});

test("invalid optional skill fields are dropped, not fatal", async (t) => {
  const record = await packageRecord(t, [{
    id: "loud",
    type: "skill",
    description: "Loud.",
    inline: "---\nname: Loud\ndescription: Loud.\ncompatibility: \"\"\n---\n# Loud\n"
  }], {});
  const [skill] = (await planInstall(record)).skills;
  assert.equal(skill.name, "loud");
  assert.ok(skill.notes.includes("compatibility dropped: it must be 1-500 characters"));
});

test("evaluation modules become a skill listing the checks and what the bridge cannot do", async (t) => {
  const record = await packageRecord(t, [{
    id: "acceptance",
    type: "evaluation",
    description: "Checks page counts.",
    path: "context-modules/acceptance/EVAL.md",
    applies_to: { success_criteria: ["four-pages"] }
  }], {
    "context-modules/acceptance/EVAL.md": "---\nformat: dev.seedspec.evaluation/0.2\nname: acceptance\n"
      + "description: Runs the generator and checks page counts.\nchecks:\n  - id: page-count\n    criterion: four-pages\n"
      + "    kind: command\n    description: studio.pdf has 4 pages.\n    run: { argv: [node, checks/count.mjs, studio.pdf, \"4\"], timeout_seconds: 30 }\n"
      + "---\n# Acceptance\n\nRun on a read-only copy.\n",
    "context-modules/acceptance/checks/count.mjs": "process.exit(0);\n"
  });
  assert.deepEqual((await planInstall(record)).skills, []);
  const plan = await planInstall(record, { types: ["evaluation"] });
  const [skill] = plan.skills;
  assert.equal(skill.name, "acceptance");
  assert.deepEqual(skill.files.map((file) => file.relativePath), ["SKILL.md", "checks/count.mjs"]);
  const markdown = skill.files[0].content.toString("utf8");
  assert.match(markdown, /^---\nname: acceptance\ndescription: Runs the generator and checks page counts\. Open to see how the delivered work will be judged/u);
  assert.match(markdown, /seedspec-type: evaluation/u);
  assert.match(markdown, /# Acceptance \(evaluation\)/u);
  assert.match(markdown, /\*\*What this skill cannot do\.\*\* An evaluation is meant to be run by someone other than the builder/u);
  assert.match(markdown, /\*\*Success criteria:\*\* `four-pages`/u);
  assert.match(markdown, /- `page-count` \(criterion `four-pages`\): studio\.pdf has 4 pages\.\n {2}command, timeout 30 s: `\["node","checks\/count\.mjs","studio\.pdf","4"\]`/u);
  assert.match(markdown, /## From the module\n\nRun on a read-only copy\./u);
  assert.deepEqual(plan.warnings, ["acceptance is an evaluation: the bridge cannot run it independently, so its checks are only words to the builder"]);
});

test("policy modules become a session-rules skill that states enforcement it cannot apply", async (t) => {
  const record = await packageRecord(t, [{
    id: "workspace-rules",
    type: "policy",
    description: "Keep the list.",
    inline: "---\nformat: dev.seedspec.policy/0.3\nname: workspace-rules\ndescription: Keep the list offline.\n"
      + "on_conflict: Stop and ask.\nrules:\n  - id: keep-list\n    strength: must\n    rule: Do not change studio.csv.\n"
      + "    enforce: { protect: [studio.csv] }\n  - id: no-curl\n    strength: should\n    rule: Do not call curl.\n"
      + "    enforce: { deny_exec: [{ regex: curl, label: network tool }] }\n  - id: tidy\n    strength: may\n    rule: Keep names short.\n"
      + "---\n# Workspace rules\n\nFor the whole session.\n"
  }], {});
  const [skill] = (await planInstall(record, { types: ["policies"] })).skills;
  const markdown = skill.files[0].content.toString("utf8");
  assert.match(markdown, /description: "Keep the list offline\. Rules for the whole session: read before starting any work in this project\."/u);
  assert.match(markdown, /\*\*What this skill cannot do\.\*\* A skill is read on demand, so these rules are not always-on context, and nothing here enforces them\./u);
  assert.match(markdown, /\*\*On conflict:\*\* Stop and ask\./u);
  assert.match(markdown, /- \*\*must\*\* `keep-list`: Do not change studio\.csv\. Enforcement the package asks for, not applied by this skill: protect `studio\.csv`\./u);
  assert.match(markdown, /- \*\*should\*\* `no-curl`: Do not call curl\. Enforcement the package asks for, not applied by this skill: deny commands matching network tool \(advisory\)\./u);
  assert.match(markdown, /- \*\*may\*\* `tidy`: Keep names short\.\n/u);
});

test("implementation profiles install only the selected root profile", async (t) => {
  const profiles = [
    { id: "node-cli", type: "implementation-profile", description: "Node CLI.", inline: "# Node CLI\n\nOne script.\n" },
    { id: "python-cli", type: "implementation-profile", description: "Python CLI.", inline: "# Python CLI\n" }
  ];
  const owner = await packageRecord(t, profiles, {});
  const vendor = await packageRecord(t, [
    { id: "vendor-profile", type: "implementation-profile", description: "Vendor.", inline: "# Vendor\n" }
  ], {});
  vendor.manifest.id = "kit";
  owner.bundledPackages = [{ declaration: { id: "kit" }, record: vendor }];

  const none = await planInstall(owner, { types: ["implementation-profile"] });
  assert.deepEqual(none.skills, []);
  assert.deepEqual(none.skipped.map(({ module, reason }) => [module, reason]), [
    ["node-cli", "no implementation profile is selected in .seedspec/project.yaml"],
    ["python-cli", "no implementation profile is selected in .seedspec/project.yaml"],
    ["vendor-profile", "a bundled package's implementation profile is not selected by project state"]
  ]);
  const selected = await planInstall(owner, { types: ["implementation-profile"], profile: "node-cli" });
  assert.deepEqual(selected.skills.map(({ name }) => name), ["node-cli"]);
  assert.match(selected.skipped[0].reason, /^not the selected implementation profile \(node-cli is selected/u);
  const markdown = selected.skills[0].files[0].content.toString("utf8");
  assert.match(markdown, /# Node CLI \(implementation profile\)/u);
  assert.match(markdown, /Only the selected profile is installed; the package's other profiles are not\./u);
  assert.match(markdown, /## From the module\n\nOne script\./u);
});

test("owner overrides still skip vendor modules when intent is not selected", async (t) => {
  const owner = await packageRecord(t, [{
    id: "decisions",
    type: "intent",
    description: "Owner decisions.",
    inline: "---\nname: decisions\ndescription: Owner decisions.\nformat: dev.seedspec.intent/0.2\noverrides:\n"
      + "  - module: print-kit/bleed\n    reason: Cut by hand.\n---\n# Decisions\n\n- Cut by hand.\n"
  }], {});
  const vendor = await packageRecord(t, [
    { id: "bleed", type: "behavior", description: "Keep a bleed.", inline: "# Bleed\n\n## Outcome\n\n- 3 mm.\n\n## Recovery\n\nAdd it.\n" },
    { id: "trim", type: "behavior", description: "Trim marks.", inline: "# Trim\n\n## Outcome\n\n- Marks.\n\n## Recovery\n\nAdd them.\n" }
  ], {});
  vendor.manifest.id = "print-kit";
  vendor.manifest.name = "Print kit";
  owner.bundledPackages = [{ declaration: { id: "print-kit" }, record: vendor }];
  const plan = await planInstall(owner, { types: ["behavior"] });
  assert.deepEqual(plan.skills.map(({ name }) => name), ["print-kit-trim"]);
  assert.equal(plan.skipped.find(({ module }) => module === "bleed").overridden, true);
  assert.equal(plan.skipped.find(({ module }) => module === "decisions").not_selected, true);
  assert.match(plan.skills[0].files[0].content.toString("utf8"), /The owner's request, SPEC\.md, and modules take precedence over it\./u);
  assert.ok(plan.warnings.includes("skills from bundled packages are installed without the owner's decisions; add --intent so they take precedence"));
});

test("install type words are a fixed set", () => {
  assert.deepEqual(normalizeInstallTypes(["skills", "Behavior", "profile", "policies"]),
    ["behavior", "implementation-profile", "policy", "skill"]);
  assert.equal(normalizeInstallTypes(["all"]).length, 8);
  assert.throws(() => normalizeInstallTypes(["checks"]), { code: "UNKNOWN_INSTALL_TYPE" });
});
