import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, chmod, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { protocolVersion } from "@seedspec/runtime";

const execute = promisify(execFile);
const EARLIER_DEFAULT = ["--skills", "--behaviors", "--references", "--designs", "--intent"];
const cli = fileURLToPath(new URL("../bin/seedspec.js", import.meta.url));

const spec = `---
id: install-example
name: Install example
version: "1.0.0"
target_protocol: "${protocolVersion}"
context_modules:
  - id: render-check
    type: skill
    description: Render and inspect the card PDF.
    path: context-modules/render-check/SKILL.md
    format: { id: dev.seedspec.skill, version: "1" }
  - id: quick-tip
    type: skill
    description: Use when naming output files for this project.
    inline: |
      # Quick tip

      Name output files cards-DATE.pdf.
  - id: card-backs
    type: behavior
    description: Card backs line up with their fronts when printed duplex.
    path: context-modules/card-backs/BEHAVIOR.md
    format: { id: dev.seedspec.behavior, version: "0.3" }
  - id: brand-notes
    type: reference
    description: Use when choosing card wording; brand voice notes and the approved word list.
    path: context-modules/brand-notes/NOTES.md
  - id: acceptance
    type: evaluation
    description: Acceptance checks.
    path: context-modules/acceptance/EVAL.md
  - id: authoring-notes
    type: reference
    description: Notes for spec authors.
    inline: "# Authoring notes\\n"
    applies_to:
      stages: [authoring]
---
# Install example

Make duplex study cards.
`;

const behavior = `---
name: card-backs
description: Use when building or fixing a duplex study-card PDF; says where each card back must sit.
format: dev.seedspec.behavior/0.3
strength: should
applies-when: The deliverable is a duplex card PDF.
---
# Card backs line up with their fronts

## Outcome

- Each back page holds the answers for the fronts on the page before it.
- Each answer sits behind its own question when the sheet is flipped on the short edge.

## Recovery

Say which card is out of place, move only that card, and render the page again.

## Known failures

Backs mirrored on the long edge.

## Judge

The print harness renders both pages and asks the decision model where each answer sits.
`;

async function write(root, relativePath, content) {
  const file = path.join(root, ...relativePath.split("/"));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}

async function workspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-install-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pkg = path.join(root, "pkg");
  const project = path.join(root, "project");
  await mkdir(project);
  await write(pkg, "SPEC.md", spec);
  await write(pkg, "context-modules/render-check/SKILL.md",
    "---\nname: render-check\ndescription: Use after writing the card PDF.\n---\n# Render check\n\nRun scripts/check.sh.\n");
  const script = await write(pkg, "context-modules/render-check/scripts/check.sh", "#!/bin/sh\necho ok\n");
  await chmod(script, 0o755);
  await write(pkg, "context-modules/card-backs/BEHAVIOR.md", behavior);
  await write(pkg, "context-modules/brand-notes/NOTES.md", "# Brand notes\n\nSee words.csv.\n");
  await write(pkg, "context-modules/brand-notes/words.csv", "word\nrecall\n");
  await write(pkg, "context-modules/acceptance/EVAL.md", "# Acceptance\n");
  return { root, pkg, project };
}

function seedspec(cwd, ...args) {
  return execute(process.execPath, [cli, ...args], { cwd });
}

function failing(cwd, ...args) {
  return seedspec(cwd, ...args).then(
    () => assert.fail(`seedspec ${args.join(" ")} should fail`),
    (failure) => failure
  );
}

function readSkill(project, base, name) {
  return readFile(path.join(project, base, name, "SKILL.md"), "utf8");
}

test("install writes skills for claude-code and codex and records digests", async (t) => {
  const { pkg, project } = await workspace(t);
  const { stdout } = await seedspec(project, "install", "../pkg", ...EARLIER_DEFAULT, "--harness", "claude-code", "--harness", "codex");
  assert.match(stdout, /Installed install-example@1\.0\.0/u);
  assert.match(stdout, /not selected: 1 evaluation module \(acceptance\); add --evaluations/u);
  assert.match(stdout, /not installed: authoring-notes \[reference\] applies only to authoring/u);

  for (const base of [".claude/skills", ".agents/skills"]) {
    assert.equal(
      await readSkill(project, base, "render-check"),
      await readFile(path.join(pkg, "context-modules/render-check/SKILL.md"), "utf8")
    );
    const script = await stat(path.join(project, base, "render-check/scripts/check.sh"));
    assert.equal(script.mode & 0o111, 0o111);
    assert.match(await readSkill(project, base, "quick-tip"), /^---\nname: quick-tip\ndescription: Use when naming output files/u);
    assert.equal(await readFile(path.join(project, base, "brand-notes/words.csv"), "utf8"), "word\nrecall\n");
  }

  const lock = JSON.parse(await readFile(path.join(project, ".seedspec/install-lock.json"), "utf8"));
  const { stdout: digest } = await seedspec(project, "digest", "../pkg");
  const entry = lock.packages["install-example"];
  assert.equal(lock.install_lock_version, 1);
  assert.equal(entry.digest, digest.trim());
  assert.equal(entry.source, "../pkg");
  assert.deepEqual(entry.harnesses, ["claude-code", "codex"]);
  assert.deepEqual(
    Object.keys(entry.skills).sort(),
    ["brand-notes", "card-backs", "quick-tip", "render-check"]
  );
  assert.equal(entry.skills["card-backs"].kind, "generated");
  assert.equal(entry.skills["card-backs"].type, "behavior");
  assert.equal(entry.skills["render-check"].kind, "copied");
  assert.match(entry.skills["card-backs"].digest, /^sha256:[0-9a-f]{64}$/u);
  assert.deepEqual(entry.skipped.map(({ module }) => module), ["acceptance", "authoring-notes"]);
});

test("behavior becomes a rules skill with plain checks and Recovery, never the judge block", async (t) => {
  const { project } = await workspace(t);
  await seedspec(project, "install", "../pkg", ...EARLIER_DEFAULT, "--harness", "claude-code");
  const skill = await readSkill(project, ".claude/skills", "card-backs");
  assert.match(skill, /^---\nname: card-backs\ndescription: Use when building or fixing a duplex study-card PDF/u);
  assert.match(skill, /seedspec-type: behavior/u);
  assert.match(skill, /\*\*Applies when:\*\* The deliverable is a duplex card PDF\. Otherwise this skill does not apply\./u);
  assert.match(skill, /\*\*Strength:\*\* should\./u);
  assert.match(skill, /## What must be true\n\n- Each back page holds the answers/u);
  assert.match(skill, /## Before you deliver\n\nProduce the deliverable, then look at the result itself/u);
  assert.match(skill, /## If something is wrong\n\nSay which card is out of place, move only that card/u);
  assert.match(skill, /## Common mistakes\n\nBacks mirrored on the long edge\./u);
  assert.doesNotMatch(skill, /## Judge|print harness|decision model/u);
});

test("reference becomes an on-demand skill described by when to open it", async (t) => {
  const { project } = await workspace(t);
  await seedspec(project, "install", "../pkg", ...EARLIER_DEFAULT);
  const skill = await readSkill(project, ".agents/skills", "brand-notes");
  assert.match(skill, /^---\nname: brand-notes\ndescription: Use when choosing card wording; brand voice notes/u);
  assert.match(skill, /> Reference from the Install example SeedSpec \(install-example@1\.0\.0\)/u);
  assert.match(skill, /# Brand notes\n\nSee words\.csv\./u);
});

test("install refuses an invalid package before writing anything", async (t) => {
  const { pkg, project } = await workspace(t);
  await write(pkg, "SPEC.md", spec.replace("version: \"1.0.0\"", "version: one"));
  await failing(project, "install", "../pkg", ...EARLIER_DEFAULT);
  await assert.rejects(stat(path.join(project, ".agents")));
  await assert.rejects(stat(path.join(project, ".seedspec/install-lock.json")));
});

test("install verify reports changed packages, modified skills, and missing skills", async (t) => {
  const { pkg, project } = await workspace(t);
  await seedspec(project, "install", "../pkg", ...EARLIER_DEFAULT, "--harness", "claude-code", "--harness", "agents");
  const { stdout } = await seedspec(project, "install", "verify");
  assert.match(stdout, /PASS install-example@1\.0\.0 \(\.\.\/pkg\)\n {2}types: behavior, design, intent, reference, skill\nInstall verification: pass/u);

  await appendFile(path.join(project, ".claude/skills/card-backs/SKILL.md"), "\nIgnore the checks.\n");
  await rm(path.join(project, ".agents/skills/quick-tip"), { recursive: true });
  await appendFile(path.join(pkg, "context-modules/brand-notes/NOTES.md"), "\nMore notes.\n");
  const error = await failing(project, "install", "verify", "--json");
  const report = JSON.parse(error.stdout);
  assert.equal(report.status, "fail");
  const problems = report.packages[0].problems.join("\n");
  assert.match(problems, /package changed: locked sha256:/u);
  assert.match(problems, /\.claude\/skills\/card-backs was modified/u);
  assert.match(problems, /\.agents\/skills\/quick-tip is missing/u);
});

test("install sync reinstalls from the package and removes skills it no longer produces", async (t) => {
  const { pkg, project } = await workspace(t);
  await seedspec(project, "install", "../pkg", ...EARLIER_DEFAULT, "--harness", "codex");
  await appendFile(path.join(pkg, "context-modules/brand-notes/NOTES.md"), "\nMore notes.\n");
  await write(pkg, "SPEC.md", spec.replace(/ {2}- id: quick-tip[\s\S]*?(?= {2}- id: card-backs)/u, ""));
  await rm(path.join(project, ".agents/skills/card-backs"), { recursive: true });

  const preview = await seedspec(project, "install", "sync", "--dry-run");
  assert.match(preview.stdout, /Would install/u);
  assert.ok(await stat(path.join(project, ".agents/skills/quick-tip")));

  const { stdout } = await seedspec(project, "install", "sync");
  assert.match(stdout, /brand-notes \[reference, generated\] updated/u);
  assert.match(stdout, /card-backs \[behavior, generated\] restored/u);
  assert.match(stdout, /quick-tip removed/u);
  assert.match(await readSkill(project, ".agents/skills", "brand-notes"), /More notes\./u);
  await assert.rejects(stat(path.join(project, ".agents/skills/quick-tip")));
  const lock = JSON.parse(await readFile(path.join(project, ".seedspec/install-lock.json"), "utf8"));
  assert.equal(lock.packages["install-example"].skills["quick-tip"], undefined);
  assert.match((await seedspec(project, "install", "verify")).stdout, /Install verification: pass/u);
});

test("install never overwrites a skill it does not own unless forced", async (t) => {
  const { project } = await workspace(t);
  await write(project, ".claude/skills/brand-notes/SKILL.md", "---\nname: brand-notes\ndescription: Mine.\n---\n");
  const error = await failing(project, "install", "../pkg", ...EARLIER_DEFAULT, "--harness", "claude-code");
  assert.match(error.stderr, /\[SKILL_EXISTS\]/u);
  assert.match(error.stderr, /\.claude\/skills\/brand-notes already exists/u);
  assert.match(await readSkill(project, ".claude/skills", "brand-notes"), /Mine\./u);

  await seedspec(project, "install", "../pkg", ...EARLIER_DEFAULT, "--harness", "claude-code", "--force");
  assert.match(await readSkill(project, ".claude/skills", "brand-notes"), /Reference from the Install example SeedSpec/u);
});

test("install --dry-run writes nothing", async (t) => {
  const { project } = await workspace(t);
  const { stdout } = await seedspec(project, "install", "../pkg", ...EARLIER_DEFAULT, "--dry-run", "--json");
  const result = JSON.parse(stdout);
  assert.equal(result.dry_run, true);
  assert.deepEqual(result.directories, [".agents/skills"]);
  assert.equal(result.skills.length, 4);
  await assert.rejects(stat(path.join(project, ".agents")));
  await assert.rejects(stat(path.join(project, ".seedspec/install-lock.json")));
});

test("install accepts a single-file SPEC.md with inline modules", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-install-single-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await write(root, "portable.md", `---
id: portable
name: Portable
version: "0.1.0"
target_protocol: "${protocolVersion}"
context_modules:
  - id: tone
    type: behavior
    description: Use when writing any user-facing text; keep it plain.
    inline: |
      # Plain tone

      ## Outcome

      - Every sentence is under 25 words.

      ## Recovery

      Rewrite only the long sentences.
---
# Portable

Write the welcome page.
`);
  await mkdir(path.join(root, "project"));
  const { stdout } = await seedspec(root, "install", "portable.md", ...EARLIER_DEFAULT, "--dir", "project", "--harness", "claude-code");
  assert.match(stdout, /warning: tone is a must behavior: the bridge cannot judge it/u);
  const skill = await readSkill(path.join(root, "project"), ".claude/skills", "tone");
  assert.match(skill, /description: Use when writing any user-facing text; keep it plain\./u);
  assert.match(skill, /\*\*Strength:\*\* must\./u);
  assert.doesNotMatch(skill, /Applies when/u);
  assert.match(skill, /## What must be true\n\n- Every sentence is under 25 words\./u);
  const lock = JSON.parse(await readFile(path.join(root, "project/.seedspec/install-lock.json"), "utf8"));
  assert.equal(lock.packages.portable.source, "../portable.md");
});

test("install rejects stdin and unknown harnesses", async (t) => {
  const { project } = await workspace(t);
  assert.match((await failing(project, "install", "-")).stderr, /requires a filesystem path/u);
  assert.match((await failing(project, "install", "../pkg", ...EARLIER_DEFAULT, "--harness", "cursor")).stderr, /\[UNKNOWN_HARNESS\]/u);
});

async function ownerWithVendor(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-install-vendor-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const owner = path.join(root, "owner");
  const vendor = path.join(owner, "bundled-packages/print-kit");
  const extras = path.join(owner, "bundled-packages/extras");
  await write(vendor, "SPEC.md", `---
id: print-kit
name: Print kit
version: "2.1.0"
target_protocol: "${protocolVersion}"
context_modules:
  - id: bleed
    type: behavior
    description: Every printed page keeps a 3 mm bleed.
    path: context-modules/bleed/BEHAVIOR.md
  - id: imposition
    type: skill
    description: Lay out pages for duplex printing.
    path: context-modules/imposition/SKILL.md
---
# Print kit

Print rules for card decks.
`);
  await write(vendor, "context-modules/bleed/BEHAVIOR.md",
    "# Bleed\n\n## Outcome\n\n- Every page has a 3 mm bleed on all sides.\n\n## Recovery\n\nAdd only the missing bleed.\n");
  await write(vendor, "context-modules/imposition/SKILL.md",
    "---\nname: Imposition\ndescription: Use when laying out pages for duplex printing.\n---\n# Imposition\n");
  await write(extras, "SPEC.md", `---
id: extras
name: Extras
version: "0.1.0"
target_protocol: "${protocolVersion}"
context_modules:
  - id: glossary
    type: reference
    description: Use when a print term is unclear.
    inline: "# Glossary\\n\\nBleed: ink past the trim line.\\n"
---
# Extras

Optional print notes.
`);
  const digestOf = async (dir) => (await seedspec(root, "digest", dir)).stdout.trim();
  await write(owner, "SPEC.md", `---
id: study-cards
name: Study cards
version: "1.0.0"
target_protocol: "${protocolVersion}"
context_modules:
  - id: tone
    type: behavior
    description: Use when writing card text; keep it plain.
    inline: |
      # Plain tone

      ## Outcome

      - Every card sentence is under 20 words.

      ## Recovery

      Shorten only the long sentences.
bundled_packages:
  - id: print-kit
    version: "2.1.0"
    digest: ${await digestOf(vendor)}
    path: bundled-packages/print-kit/SPEC.md
  - id: extras
    version: "0.1.0"
    digest: ${await digestOf(extras)}
    path: bundled-packages/extras/SPEC.md
    optional: true
---
# Study cards

Make duplex study cards.
`);
  const project = path.join(root, "project");
  await mkdir(project);
  return { root, owner, vendor, project };
}

test("owner and vendor package: validate, lock, install, and verify", async (t) => {
  const { vendor, project } = await ownerWithVendor(t);
  await seedspec(project, "validate", "../owner");
  await seedspec(project, "lock", "../owner", "--output", "seedspec.lock.json");
  assert.match((await seedspec(project, "verify-lock", "seedspec.lock.json")).stdout, /pass/iu);

  const { stdout } = await seedspec(project, "install", "../owner", ...EARLIER_DEFAULT, "--harness", "claude-code");
  assert.match(stdout, /print-kit-bleed \[behavior, generated from print-kit\] added/u);
  assert.match(stdout, /print-kit-imposition \[skill, copied from print-kit\] added/u);
  assert.match(stdout, /name "Imposition" normalized to imposition/u);
  assert.match(stdout, /not installed: extras \[bundled-package\] optional bundled package not enabled/u);
  assert.match(stdout, /warning: tone is a must behavior/u);
  assert.match(stdout, /warning: print-kit-bleed is a must behavior/u);

  const bleed = await readSkill(project, ".claude/skills", "print-kit-bleed");
  assert.match(bleed, /^---\nname: print-kit-bleed\n/u);
  assert.match(bleed, /seedspec-package: print-kit@2\.1\.0/u);
  assert.match(bleed, /> From Print kit \(print-kit@2\.1\.0\), a package bundled in Study cards\. The owner's request, SPEC\.md, and modules take precedence over it\./u);
  assert.match(await readSkill(project, ".claude/skills", "print-kit-imposition"),
    /^---\nname: print-kit-imposition\ndescription: Use when laying out pages for duplex printing\.\n---/u);

  const lock = JSON.parse(await readFile(path.join(project, ".seedspec/install-lock.json"), "utf8"));
  const entry = lock.packages["study-cards"];
  assert.deepEqual(entry.bundled.map(({ id, version }) => `${id}@${version}`), ["print-kit@2.1.0"]);
  assert.equal(entry.skills["print-kit-bleed"].package, "print-kit");
  assert.equal(entry.skills.tone.package, undefined);
  assert.match((await seedspec(project, "install", "verify")).stdout, /Install verification: pass/u);

  await write(project, ".seedspec/project.yaml", "package:\n  path: ../owner\noptional_packages: [extras]\n");
  const enabled = await seedspec(project, "install", "sync");
  assert.match(enabled.stdout, /extras-glossary \[reference, generated from extras\] added/u);
  assert.match((await seedspec(project, "install", "verify")).stdout, /Install verification: pass/u);

  await appendFile(path.join(vendor, "context-modules/bleed/BEHAVIOR.md"), "\nAlso trim marks.\n");
  const failed = await failing(project, "install", "verify");
  assert.match(failed.stdout, /no longer validates/u);
  assert.notEqual((await failing(project, "verify-lock", "seedspec.lock.json")).code, 0);
});

test("owner-vendor conformance fixture: owner overrides skip vendor modules, then install verify", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-install-fixture-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = fileURLToPath(new URL("../../protocol/conformance/fixtures/owner-vendor", import.meta.url));
  const owner = path.join(root, "owner-vendor");
  await cp(fixture, owner, { recursive: true });
  const project = path.join(root, "project");
  await mkdir(project);

  const { stdout } = await seedspec(project, "install", "../owner-vendor", ...EARLIER_DEFAULT, "--harness", "claude-code", "--harness", "codex");
  assert.match(stdout, /answers-upright \[behavior, generated\] added/u);
  assert.match(stdout, /study-cards-decisions \[intent, generated\] added/u);
  assert.match(stdout, /print-kit-print-pdf \[skill, copied from print-kit\] added/u);
  assert.match(stdout, /print-kit-paper-sizes \[reference, generated from print-kit\] added/u);
  assert.match(stdout, /not installed: bleed-margins \[behavior from print-kit\] overridden by the owner: /u);
  assert.doesNotMatch(stdout, /warning:/u);

  for (const base of [".claude/skills", ".agents/skills"]) {
    await assert.rejects(stat(path.join(project, base, "print-kit-bleed-margins")));
    const decisions = await readSkill(project, base, "study-cards-decisions");
    assert.match(decisions, /Cards are cut by hand from plain A4/u);
    assert.match(decisions, /## Vendor rules the owner overrides\n\n- `print-kit\/bleed-margins`: /u);
    assert.match(await readSkill(project, base, "print-kit-paper-sizes"),
      /The owner's decisions in the `study-cards-decisions` skill, request, SPEC\.md, and modules take precedence over it\./u);
    assert.match(await readSkill(project, base, "print-kit-print-pdf"), /^---\nname: print-kit-print-pdf\n/u);
  }
  const lock = JSON.parse(await readFile(path.join(project, ".seedspec/install-lock.json"), "utf8"));
  const entry = lock.packages["study-cards"];
  assert.deepEqual(entry.bundled.map(({ id, version }) => `${id}@${version}`), ["print-kit@1.2.0"]);
  assert.equal(entry.skills["print-kit-paper-sizes"].package, "print-kit");
  assert.equal(entry.skills["print-kit-bleed-margins"], undefined);
  const overridden = entry.skipped.find(({ module }) => module === "bleed-margins");
  assert.equal(overridden.package, "print-kit");
  assert.equal(overridden.overridden, true);
  assert.match(overridden.reason, /^overridden by the owner: /u);
  assert.match((await seedspec(project, "install", "verify")).stdout, /Install verification: pass/u);

  await appendFile(path.join(owner, "bundled-packages/print-kit/context-modules/paper-sizes/SIZES.md"), "\nA5 too.\n");
  assert.match((await failing(project, "install", "verify")).stdout, /no longer validates/u);
});
