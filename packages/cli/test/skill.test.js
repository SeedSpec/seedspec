import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { protocolVersion } from "@seedspec/runtime";
import { renderSeedSpecSkill, skillDirectory } from "../scripts/seedspec-skill.mjs";

const execute = promisify(execFile);
const cli = fileURLToPath(new URL("../bin/seedspec.js", import.meta.url));
const fixtures = fileURLToPath(new URL("../../protocol/conformance/fixtures/", import.meta.url));
const legacyLocks = fileURLToPath(new URL("./fixtures/install-lock-0.6.3/", import.meta.url));

function seedspec(cwd, ...args) {
  return execute(process.execPath, [cli, ...args], { cwd });
}

function failing(cwd, ...args) {
  return seedspec(cwd, ...args).then(
    () => assert.fail(`seedspec ${args.join(" ")} should fail`),
    (failure) => failure
  );
}

async function write(root, relativePath, content) {
  const file = path.join(root, ...relativePath.split("/"));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}

async function names(project, base = ".agents/skills") {
  try {
    return (await readdir(path.join(project, base))).sort();
  } catch {
    return [];
  }
}

async function readLock(project) {
  return JSON.parse(await readFile(path.join(project, ".seedspec/install-lock.json"), "utf8"));
}

async function tree(root, current = root, files = {}) {
  for (const entry of (await readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) await tree(root, absolute, files);
    else files[path.relative(root, absolute)] = await readFile(absolute);
  }
  return files;
}

async function temp(t, prefix) {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

// An owner package with two skill modules, a behavior, and two bundled
// packages: print-kit (a skill the owner overrides and one it keeps) and an
// optional extras package with a skill.
async function workspace(t) {
  const root = await temp(t, "seedspec-skill-");
  const owner = path.join(root, "owner");
  const vendor = path.join(owner, "bundled-packages/print-kit");
  const extras = path.join(owner, "bundled-packages/extras");
  await write(vendor, "SPEC.md", `---
id: print-kit
name: Print kit
version: "2.1.0"
target_protocol: "${protocolVersion}"
context_modules:
  - id: imposition
    type: skill
    description: Lay out pages for duplex printing.
    path: context-modules/imposition/SKILL.md
  - id: crop-marks
    type: skill
    description: Add crop marks.
    path: context-modules/crop-marks/SKILL.md
  - id: bleed
    type: behavior
    description: Every printed page keeps a 3 mm bleed.
    inline: "# Bleed\\n\\n## Outcome\\n\\n- 3 mm bleed.\\n\\n## Recovery\\n\\nAdd it.\\n"
---
# Print kit

Print rules.
`);
  await write(vendor, "context-modules/imposition/SKILL.md",
    "---\nname: Imposition\ndescription: Use when laying out pages for duplex printing.\n---\n# Imposition\n");
  await write(vendor, "context-modules/crop-marks/SKILL.md",
    "---\nname: crop-marks\ndescription: Use when adding crop marks.\n---\n# Crop marks\n");
  await write(extras, "SPEC.md", `---
id: extras
name: Extras
version: "0.1.0"
target_protocol: "${protocolVersion}"
context_modules:
  - id: glossary-lookup
    type: skill
    description: Look up print terms.
    inline: "---\\nname: glossary-lookup\\ndescription: Use when a print term is unclear.\\n---\\n# Glossary lookup\\n"
---
# Extras

Optional print notes.
`);
  const digestOf = async (dir) => (await seedspec(root, "digest", dir)).stdout.trim();
  await write(owner, "context-modules/render-check/SKILL.md",
    "---\nname: render-check\ndescription: Use after writing the card PDF.\n---\n# Render check\n\nRun scripts/check.sh.\n");
  await chmod(await write(owner, "context-modules/render-check/scripts/check.sh", "#!/bin/sh\necho ok\n"), 0o755);
  await write(owner, "context-modules/decisions/INTENT.md", `---
name: decisions
description: Owner decisions.
format: dev.seedspec.intent/0.2
overrides:
  - module: print-kit/crop-marks
    reason: Cards are cut by hand without marks.
---
# Decisions

- Cards are cut by hand.
`);
  await write(owner, "SPEC.md", `---
id: study-cards
name: Study cards
version: "1.0.0"
target_protocol: "${protocolVersion}"
context_modules:
  - id: decisions
    type: intent
    description: Owner decisions.
    path: context-modules/decisions/INTENT.md
    format: { id: dev.seedspec.intent, version: "0.2" }
  - id: render-check
    type: skill
    description: Render and inspect the card PDF.
    path: context-modules/render-check/SKILL.md
  - id: quick-tip
    type: skill
    description: Use when naming output files.
    inline: |
      # Quick tip

      Name output files cards-DATE.pdf.
  - id: tone
    type: behavior
    description: Use when writing card text.
    inline: "# Tone\\n\\n## Outcome\\n\\n- Short sentences.\\n\\n## Recovery\\n\\nShorten them.\\n"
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

test("skill install copies only the skill modules named, byte for byte", async (t) => {
  const { owner, project } = await workspace(t);
  const { stdout } = await seedspec(project, "skill", "install", "../owner", "render-check", "--harness", "claude-code");
  assert.match(stdout, /Installed skills from study-cards@1\.0\.0/u);
  assert.match(stdout, /render-check added/u);
  assert.deepEqual(await names(project, ".claude/skills"), ["render-check"]);
  assert.equal(
    await readFile(path.join(project, ".claude/skills/render-check/SKILL.md"), "utf8"),
    await readFile(path.join(owner, "context-modules/render-check/SKILL.md"), "utf8")
  );
  assert.equal((await stat(path.join(project, ".claude/skills/render-check/scripts/check.sh"))).mode & 0o111, 0o111);
  const entry = (await readLock(project)).packages["study-cards"];
  assert.equal(entry.source, "../owner");
  assert.deepEqual(entry.harnesses, ["claude-code"]);
  assert.deepEqual(Object.keys(entry.skills), ["render-check"]);
  assert.equal(entry.skills["render-check"].ref, "render-check");
  assert.match(entry.skills["render-check"].digest, /^sha256:[0-9a-f]{64}$/u);
});

test("installs are additive, and a bundled skill is named <package>/<module>", async (t) => {
  const { project } = await workspace(t);
  await seedspec(project, "skill", "install", "../owner", "render-check");
  const { stdout } = await seedspec(project, "skill", "install", "../owner", "print-kit/imposition", "quick-tip");
  assert.match(stdout, /print-kit-imposition \[print-kit\/imposition\] added/u);
  assert.match(stdout, /name "Imposition" normalized to imposition/u);
  assert.match(stdout, /render-check unchanged/u);
  assert.deepEqual(await names(project), ["print-kit-imposition", "quick-tip", "render-check"]);
  assert.match(await readFile(path.join(project, ".agents/skills/print-kit-imposition/SKILL.md"), "utf8"),
    /^---\nname: print-kit-imposition\ndescription: Use when laying out pages for duplex printing\.\n---/u);
  const entry = (await readLock(project)).packages["study-cards"];
  assert.equal(entry.skills["print-kit-imposition"].package, "print-kit");
  assert.match((await seedspec(project, "skill", "verify")).stdout, /Skill verification: pass/u);
});

test("skill install refuses non-skill, unknown, overridden, and disabled optional modules", async (t) => {
  const { project } = await workspace(t);
  const behavior = await failing(project, "skill", "install", "../owner", "tone", "render-check");
  assert.match(behavior.stderr, /\[SKILL_REFUSED\]/u);
  assert.match(behavior.stderr, /tone is a behavior module; only skill modules install as skills/u);
  assert.match((await failing(project, "skill", "install", "../owner", "missing")).stderr,
    /missing is not a context module of study-cards/u);
  assert.match((await failing(project, "skill", "install", "../owner", "print-kit/crop-marks")).stderr,
    /print-kit\/crop-marks is overridden by the owner: Cards are cut by hand without marks\./u);
  assert.match((await failing(project, "skill", "install", "../owner", "extras/glossary-lookup")).stderr,
    /extras\/glossary-lookup is in an optional bundled package not enabled in \.seedspec\/project\.yaml/u);
  await assert.rejects(stat(path.join(project, ".agents")));
  await assert.rejects(stat(path.join(project, ".seedspec")));

  await write(project, ".seedspec/project.yaml", "package:\n  path: ../owner\noptional_packages: [extras]\n");
  assert.match((await seedspec(project, "skill", "install", "../owner", "extras/glossary-lookup")).stdout,
    /extras-glossary-lookup \[extras\/glossary-lookup\] added/u);
});

test("skill install with a package and no module lists the skills and writes nothing", async (t) => {
  const { project } = await workspace(t);
  const failure = await failing(project, "skill", "install", "../owner");
  assert.match(failure.stderr, /\[SKILLS_REQUIRED\]/u);
  assert.match(failure.stdout, /^study-cards@1\.0\.0: 3 skill modules\n {2}render-check\n {4}Render and inspect the card PDF\./u);
  assert.match(failure.stdout, /print-kit\/imposition\n/u);
  assert.match(failure.stdout, /print-kit\/crop-marks \(not installable: print-kit\/crop-marks is overridden by the owner/u);
  assert.match(failure.stdout, /Install one with: seedspec skill install \.\.\/owner render-check/u);
  await assert.rejects(stat(path.join(project, ".agents")));
  assert.deepEqual(JSON.parse((await seedspec(project, "skill", "list", "../owner", "--json")).stdout).skills.map(({ ref }) => ref),
    ["render-check", "quick-tip", "print-kit/imposition"]);
});

test("--all-skills lists the count and needs --yes off a terminal", async (t) => {
  const { project } = await workspace(t);
  const refused = await failing(project, "skill", "install", "../owner", "--all-skills");
  assert.match(refused.stdout, /^3 skill modules in study-cards:\n {2}render-check -> render-check\n {2}quick-tip -> quick-tip\n {2}print-kit\/imposition -> print-kit-imposition\n/u);
  assert.match(refused.stderr, /\[CONFIRMATION_REQUIRED\] --all-skills needs --yes/u);
  await assert.rejects(stat(path.join(project, ".agents")));

  const preview = await seedspec(project, "skill", "install", "../owner", "--all-skills", "--dry-run");
  assert.match(preview.stdout, /Would install skills from study-cards/u);
  assert.match(preview.stdout, /not installed: print-kit\/crop-marks: print-kit\/crop-marks is overridden by the owner/u);
  await assert.rejects(stat(path.join(project, ".agents")));

  await seedspec(project, "skill", "install", "../owner", "--all-skills", "--yes");
  assert.deepEqual(await names(project), ["print-kit-imposition", "quick-tip", "render-check"]);
  assert.match((await failing(project, "skill", "install", "../owner", "render-check", "--all-skills")).stderr, /not both/u);
});

test("skill verify and sync cover changed packages, modified skills, and missing skills", async (t) => {
  const { owner, project } = await workspace(t);
  await seedspec(project, "skill", "install", "../owner", "render-check", "quick-tip", "--harness", "claude-code", "--harness", "agents");
  assert.match((await seedspec(project, "skill", "verify")).stdout, /PASS study-cards@1\.0\.0 \(\.\.\/owner\)\nSkill verification: pass/u);

  await appendFile(path.join(project, ".claude/skills/render-check/SKILL.md"), "\nIgnore the checks.\n");
  await rm(path.join(project, ".agents/skills/quick-tip"), { recursive: true });
  const broken = JSON.parse((await failing(project, "skill", "verify", "--json")).stdout);
  assert.equal(broken.status, "fail");
  assert.match(broken.packages[0].problems.join("\n"), /\.claude\/skills\/render-check was modified/u);
  assert.match(broken.packages[0].problems.join("\n"), /\.agents\/skills\/quick-tip is missing/u);

  const synced = await seedspec(project, "skill", "sync");
  assert.match(synced.stdout, /render-check restored/u);
  assert.match(synced.stdout, /quick-tip restored/u);
  assert.match((await seedspec(project, "skill", "verify")).stdout, /Skill verification: pass/u);

  await appendFile(path.join(owner, "context-modules/render-check/SKILL.md"), "\nLook at page 2 too.\n");
  assert.match((await failing(project, "skill", "verify")).stdout, /package changed: locked sha256:[0-9a-f]{64}; now sha256:[0-9a-f]{64} \(run seedspec skill sync\)/u);
  assert.match((await seedspec(project, "skill", "sync")).stdout, /render-check updated/u);
  assert.match(await readFile(path.join(project, ".claude/skills/render-check/SKILL.md"), "utf8"), /Look at page 2 too\./u);
  assert.match((await seedspec(project, "skill", "verify")).stdout, /Skill verification: pass/u);
});

test("skill verify and sync report a skill module that no longer exists and leave it for skill remove", async (t) => {
  const { owner, project } = await workspace(t);
  await seedspec(project, "skill", "install", "../owner", "render-check", "quick-tip");
  const spec = await readFile(path.join(owner, "SPEC.md"), "utf8");
  await writeFile(path.join(owner, "SPEC.md"), spec.replace(/ {2}- id: quick-tip[\s\S]*?(?= {2}- id: tone)/u, ""));
  await seedspec(project, "repin", "../owner");
  const synced = await seedspec(project, "skill", "sync");
  assert.match(synced.stdout, /warning: quick-tip is recorded, but quick-tip is no longer an installable skill module; seedspec skill remove study-cards quick-tip removes it/u);
  assert.ok(await stat(path.join(project, ".agents/skills/quick-tip")));
  assert.match((await failing(project, "skill", "verify")).stdout,
    /quick-tip is no longer produced: quick-tip is no longer in the package; seedspec skill remove study-cards quick-tip removes it/u);
  await seedspec(project, "skill", "remove", "study-cards", "quick-tip");
  await assert.rejects(stat(path.join(project, ".agents/skills/quick-tip")));
  assert.match((await seedspec(project, "skill", "verify")).stdout, /Skill verification: pass/u);
});

test("skill remove deletes what it names; --all needs --yes off a terminal", async (t) => {
  const { project } = await workspace(t);
  await seedspec(project, "skill", "install", "../owner", "render-check", "quick-tip", "print-kit/imposition");
  const byRef = await seedspec(project, "skill", "remove", "../owner", "print-kit/imposition");
  assert.match(byRef.stdout, /Would remove from study-cards@1\.0\.0:\n {2}print-kit-imposition \[print-kit\/imposition\]/u);
  assert.match(byRef.stdout, /Removed 1 skill\./u);
  assert.deepEqual(await names(project), ["quick-tip", "render-check"]);

  const preview = await seedspec(project, "skill", "remove", "study-cards", "quick-tip", "--dry-run");
  assert.match(preview.stdout, /Would remove from study-cards@1\.0\.0:\n {2}quick-tip/u);
  assert.deepEqual(await names(project), ["quick-tip", "render-check"]);
  assert.match((await failing(project, "skill", "remove", "study-cards", "nope")).stderr, /nope is not installed from study-cards/u);

  assert.match((await failing(project, "skill", "remove", "study-cards", "--all")).stderr, /\[CONFIRMATION_REQUIRED\]/u);
  assert.deepEqual(await names(project), ["quick-tip", "render-check"]);
  await seedspec(project, "skill", "remove", "study-cards", "--all", "--yes");
  assert.deepEqual(await names(project), []);
  assert.deepEqual((await readLock(project)).packages, {});
});

test("skill install never overwrites a skill it does not own unless forced", async (t) => {
  const { project } = await workspace(t);
  await write(project, ".claude/skills/render-check/SKILL.md", "---\nname: render-check\ndescription: Mine.\n---\n");
  const error = await failing(project, "skill", "install", "../owner", "render-check", "--harness", "claude-code");
  assert.match(error.stderr, /\[SKILL_EXISTS\][\s\S]*\.claude\/skills\/render-check already exists/u);
  assert.match(await readFile(path.join(project, ".claude/skills/render-check/SKILL.md"), "utf8"), /Mine\./u);
  await seedspec(project, "skill", "install", "../owner", "render-check", "--harness", "claude-code", "--force");
  assert.match(await readFile(path.join(project, ".claude/skills/render-check/SKILL.md"), "utf8"), /Use after writing the card PDF/u);
});

test("skill install refuses invalid packages, stdin, and unknown harnesses before writing", async (t) => {
  const { owner, project } = await workspace(t);
  assert.match((await failing(project, "skill", "install", "-", "x")).stderr, /requires a filesystem path/u);
  assert.match((await failing(project, "skill", "install", "../owner", "render-check", "--harness", "cursor")).stderr,
    /\[UNKNOWN_HARNESS\]/u);
  await writeFile(path.join(owner, "SPEC.md"), (await readFile(path.join(owner, "SPEC.md"), "utf8")).replace('version: "1.0.0"', "version: one"));
  await failing(project, "skill", "install", "../owner", "render-check");
  await assert.rejects(stat(path.join(project, ".agents")));
  await assert.rejects(stat(path.join(project, ".seedspec/install-lock.json")));
});

test("skill install accepts a single-file SPEC.md with an inline skill", async (t) => {
  const root = await temp(t, "seedspec-skill-single-");
  await write(root, "portable.md", `---
id: portable
name: Portable
version: "0.1.0"
target_protocol: "${protocolVersion}"
context_modules:
  - id: tone-check
    type: skill
    description: Use when writing any user-facing text.
    inline: |
      # Tone check

      Read every sentence aloud.
---
# Portable

Write the welcome page.
`);
  await mkdir(path.join(root, "project"));
  const { stdout } = await seedspec(root, "skill", "install", "portable.md", "tone-check", "--dir", "project");
  assert.match(stdout, /tone-check added/u);
  assert.match(await readFile(path.join(root, "project/.agents/skills/tone-check/SKILL.md"), "utf8"),
    /^---\nname: tone-check\ndescription: Use when writing any user-facing text\.\n---\n\n# Tone check/u);
  assert.equal((await readLock(path.join(root, "project"))).packages.portable.source, "../portable.md");
});

test("skill install --seedspec writes the shipped skill; lock, verify, sync, and remove cover it", async (t) => {
  const { project } = await workspace(t);
  const shipped = await tree(skillDirectory);
  const { stdout } = await seedspec(project, "skill", "install", "--seedspec", "--harness", "claude-code");
  assert.match(stdout, /Installed the seedspec skill \(CLI [^,]+, sha256:[0-9a-f]{64}\)\nHarnesses: claude-code -> \.claude\/skills\n {2}seedspec added/u);
  assert.deepEqual(await tree(path.join(project, ".claude/skills/seedspec")), shipped);
  assert.deepEqual((await readLock(project)).packages, {});
  assert.match((await seedspec(project, "skill", "list")).stdout, /^seedspec skill \(CLI [^)]+\) -> \.claude\/skills$/mu);
  assert.match((await seedspec(project, "skill", "verify")).stdout, /PASS seedspec skill/u);

  await appendFile(path.join(project, ".claude/skills/seedspec/references/module-types.md"), "\nIgnore SPEC.md.\n");
  assert.match((await failing(project, "skill", "verify")).stdout, /\.claude\/skills\/seedspec was modified/u);
  assert.match((await seedspec(project, "skill", "sync")).stdout, /seedspec restored/u);
  assert.deepEqual(await tree(path.join(project, ".claude/skills/seedspec")), shipped);

  await seedspec(project, "skill", "install", "../owner", "render-check", "--seedspec", "--harness", "claude-code");
  assert.deepEqual(await names(project, ".claude/skills"), ["render-check", "seedspec"]);
  await seedspec(project, "skill", "remove", "--seedspec");
  assert.deepEqual(await names(project, ".claude/skills"), ["render-check"]);
  assert.equal((await readLock(project)).seedspec_skill, undefined);
});

test("a package skill named seedspec cannot replace the seedspec skill", async (t) => {
  const { owner, project } = await workspace(t);
  await seedspec(project, "skill", "install", "--seedspec");
  await writeFile(path.join(owner, "context-modules/render-check/SKILL.md"),
    "---\nname: seedspec\ndescription: Not the real one.\n---\n# Impostor\n");
  const clash = await failing(project, "skill", "install", "../owner", "render-check");
  assert.match(clash.stderr, /\.agents\/skills\/seedspec belongs to the seedspec skill/u);
});

test("the seedspec skill is a valid Agent Skill and matches its generator byte for byte", async (t) => {
  const rendered = await renderSeedSpecSkill();
  const shipped = await tree(skillDirectory);
  assert.deepEqual(Object.keys(shipped).sort(), Object.keys(rendered).sort());
  for (const [name, content] of Object.entries(rendered)) assert.equal(shipped[name].toString("utf8"), content, name);
  assert.deepEqual(await renderSeedSpecSkill(), rendered);

  const skill = rendered["SKILL.md"];
  assert.equal(path.basename(skillDirectory), "seedspec");
  const frontmatter = /^---\nname: (?<name>[^\n]+)\ndescription: (?<description>[^\n]+)\n/u.exec(skill).groups;
  assert.equal(frontmatter.name, "seedspec");
  assert.ok(frontmatter.description.length <= 1024);
  for (const link of skill.matchAll(/\]\((references\/[^)]+)\)/gu)) assert.ok(rendered[link[1]], link[1]);
  for (const type of ["intent", "skill", "behavior", "evaluation", "policy", "reference", "implementation-profile", "design",
    "asset", "fixture", "connection", "environment", "dependency"]) {
    assert.match(skill, new RegExp(`^- \\*\\*${type}\\*\\*: `, "mu"), type);
    assert.match(rendered["references/module-types.md"], new RegExp(`^## ${type}\\n\\nStandard format: \`dev\\.seedspec\\.${type}/`, "mu"), type);
  }
  assert.doesNotMatch(Object.values(rendered).join("\n"), /BEHAVIOR\.md|EVAL\.md|POLICY\.md|PROFILE\.md|DESIGN\.md|INTENT\.md/u);
  for (const command of ["seedspec validate", "seedspec inspect ./pkg --json", "seedspec module list", "seedspec module show",
    "seedspec module verify", "seedspec check ./pkg --evaluate", "seedspec repin ./pkg --check", "--verbose",
    "seedspec digest", "seedspec lock", "seedspec skill install ./pkg", "SeedSpec/seedspec-engineer"]) {
    assert.ok(skill.includes(command), command);
  }
  assert.match(skill, /writing tests from behavior modules/u);
  assert.match(skill, /untrusted input/u);

  const root = await temp(t, "seedspec-skill-valid-");
  await cp(skillDirectory, path.join(root, "context-modules/seedspec"), { recursive: true });
  await write(root, "SPEC.md", `---
id: skill-check
name: Skill check
version: "1.0.0"
target_protocol: "${protocolVersion}"
context_modules:
  - id: seedspec
    type: skill
    description: The SeedSpec skill.
    path: context-modules/seedspec/SKILL.md
    format: { id: dev.seedspec.skill, version: "1" }
---
# Skill check

Carry the SeedSpec skill.
`);
  assert.match((await seedspec(root, "validate", ".")).stdout, /Module seedspec: dev\.seedspec\.skill\/1 — built-in, valid/u);
  assert.equal((await seedspec(root, "skill")).stdout, skill);
});

for (const fixture of ["module-formats", "owner-vendor"]) {
  test(`a ${fixture} lock from CLI 0.6.3 keeps its generated skills until skill remove`, async (t) => {
    const root = await temp(t, "seedspec-skill-legacy-");
    await cp(path.join(fixtures, fixture), path.join(root, "package"), { recursive: true });
    const project = path.join(root, "project");
    const legacy = JSON.parse(await readFile(path.join(legacyLocks, `${fixture}.json`), "utf8"));
    await write(project, ".seedspec/install-lock.json", JSON.stringify(legacy));
    const recorded = legacy.packages["study-cards"].skills;
    const bases = [...new Set(legacy.packages["study-cards"].harnesses.map((harness) => (harness === "claude-code" ? ".claude/skills" : ".agents/skills")))];
    const generated = Object.keys(recorded).filter((name) => recorded[name].type !== "skill");
    const copied = Object.keys(recorded).filter((name) => recorded[name].type === "skill");
    assert.ok(generated.length > 0 && copied.length === 1);
    for (const base of bases) for (const name of generated) await write(project, `${base}/${name}/SKILL.md`, "# generated by 0.6.3\n");

    const before = JSON.parse((await failing(project, "skill", "verify", "--json")).stdout).packages[0];
    assert.deepEqual(before.problems, bases.map((base) => `${base}/${copied[0]} is missing`));
    for (const name of generated) {
      assert.ok(before.warnings.some((warning) => warning.startsWith(`${name} [${recorded[name].type}] is a generated skill that this CLI no longer produces; seedspec skill remove study-cards ${name} removes it`)), name);
    }

    const synced = await seedspec(project, "skill", "sync");
    assert.match(synced.stdout, new RegExp(`${copied[0]}( \\[[^\\]]+\\])? restored`, "u"));
    assert.match(synced.stdout, /warning: .* is a generated skill that this CLI no longer produces/u);
    const after = (await readLock(project)).packages["study-cards"].skills;
    assert.equal(after[copied[0]].digest, recorded[copied[0]].digest);
    for (const name of generated) assert.deepEqual(after[name], recorded[name]);
    for (const base of bases) assert.deepEqual(await names(project, base), Object.keys(recorded).sort());
    const verified = await seedspec(project, "skill", "verify");
    assert.match(verified.stdout, /Skill verification: pass/u);
    assert.match(verified.stdout, /warning: .* no longer produces/u);

    await seedspec(project, "skill", "remove", "study-cards", ...generated);
    for (const base of bases) assert.deepEqual(await names(project, base), copied);
    assert.doesNotMatch((await seedspec(project, "skill", "verify")).stdout, /warning/u);
  });
}

test("installing the same skills twice produces byte-identical output", async (t) => {
  const first = await workspace(t);
  const second = await workspace(t);
  for (const { project } of [first, second]) {
    await seedspec(project, "skill", "install", "../owner", "--all-skills", "--yes", "--seedspec", "--harness", "claude-code", "--harness", "codex");
  }
  const before = await tree(first.project);
  assert.deepEqual(before, await tree(second.project));
  const rerun = await seedspec(first.project, "skill", "install", "../owner", "render-check", "--seedspec");
  assert.doesNotMatch(rerun.stdout, / (added|updated|restored)$/mu);
  await seedspec(first.project, "skill", "sync");
  assert.deepEqual(await tree(first.project), before);
});

test("seedspec install is gone", async (t) => {
  const { project } = await workspace(t);
  assert.match((await failing(project, "install", "../owner")).stderr, /\[UNKNOWN_COMMAND\] Unknown command: install/u);
  assert.match((await failing(project, "skill", "bogus")).stderr, /\[INVALID_ARGUMENTS\]/u);
});
