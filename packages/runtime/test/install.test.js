import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { planInstall } from "../src/index.js";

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

test("a behavior whose generated skill would expose judge configuration is not installed", async (t) => {
  const record = await packageRecord(t, [{
    id: "badge-colour",
    type: "behavior",
    description: "The badge uses the accent colour.",
    inline: "# Badge colour\n\n## Outcome\n\n- Clef answers yes to the badge colour question.\n\n## Recovery\n\nChange only the badge.\n"
  }], {});
  const plan = await planInstall(record);
  assert.deepEqual(plan.skills, []);
  assert.equal(plan.skipped[0].module, "badge-colour");
  assert.match(plan.skipped[0].reason, /judge configuration/u);
});

test("behavior wording that only resembles judge terms is installed", async (t) => {
  const record = await packageRecord(t, [{
    id: "door-plan",
    type: "behavior",
    description: "Use when drawing the floor plan.",
    inline: "# Door plan\n\n## Outcome\n\n- Every door threshold is drawn on the floor plan.\n\n## Recovery\n\n"
      + "Redraw only the missing thresholds. ```judge blocks belong to the judge, not here.\n"
  }], {});
  const plan = await planInstall(record);
  assert.deepEqual(plan.skipped, []);
  assert.match(plan.skills[0].files[0].content.toString("utf8"), /Every door threshold is drawn on the floor plan\./u);
});

test("a behavior body that carries a judge block is not installed", async (t) => {
  const record = await packageRecord(t, [{
    id: "raw-rules",
    type: "behavior",
    description: "Raw rules.",
    inline: "# Raw rules\n\nKeep it short.\n\n```judge\nfacts: []\n```\n"
  }], {});
  const plan = await planInstall(record);
  assert.deepEqual(plan.skills, []);
  assert.match(plan.skipped[0].reason, /judge configuration/u);
});

test("a behavior without Outcome and Recovery sections keeps its whole body as the rules", async (t) => {
  const record = await packageRecord(t, [{
    id: "plain-tone",
    type: "behavior",
    description: "Use when writing user-facing text.",
    inline: "# Plain tone\n\nUse short sentences.\n"
  }], {});
  const [skill] = (await planInstall(record)).skills;
  const markdown = skill.files[0].content.toString("utf8");
  assert.match(markdown, /## What must be true\n\nUse short sentences\.\n\n## Before you deliver/u);
  assert.doesNotMatch(markdown, /## If something is wrong/u);
});

test("two modules that produce the same skill name are refused", async (t) => {
  const record = await packageRecord(t, [
    { id: "tone", type: "reference", description: "Tone notes.", inline: "# Tone\n" },
    { id: "tone.v2", type: "skill", description: "Tone skill.", inline: "---\nname: tone\ndescription: Tone.\n---\n# Tone\n" }
  ], {});
  await assert.rejects(planInstall(record), { code: "SKILL_NAME_COLLISION" });
});

test("skill modules must be valid Agent Skills and live in their own folder", async (t) => {
  const invalid = await packageRecord(t, [{
    id: "loud",
    type: "skill",
    description: "Loud.",
    inline: "---\nname: Loud_Skill\ndescription: Loud.\n---\n# Loud\n"
  }], {});
  await assert.rejects(planInstall(invalid), { code: "INVALID_SKILL" });

  const flat = await packageRecord(t, [{
    id: "flat",
    type: "skill",
    description: "Flat.",
    path: "context-modules/SKILL.md"
  }], { "context-modules/SKILL.md": "---\nname: flat\ndescription: Flat.\n---\n" });
  await assert.rejects(planInstall(flat), { code: "INVALID_CONTEXT_MODULE_PATH" });
});
