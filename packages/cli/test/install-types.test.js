import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { LEGACY_INSTALL_TYPES, summarizeInstallTypes } from "@seedspec/runtime";
import { chooseInstallTypes, confirmInstall, parseTypeAnswer } from "../bin/install-prompt.js";
import { renderSeedSpecSkill, skillPath } from "../scripts/seedspec-skill.mjs";

const execute = promisify(execFile);
const cli = fileURLToPath(new URL("../bin/seedspec.js", import.meta.url));
const fixtures = fileURLToPath(new URL("../../protocol/conformance/fixtures/", import.meta.url));
const legacyLocks = fileURLToPath(new URL("./fixtures/install-lock-0.6.3/", import.meta.url));

const TYPE_SKILLS = {
  "--intent": ["study-cards-decisions"],
  "--skills": ["print-cards"],
  "--behaviors": ["card-text-fits", "short-edge-study-card-backs"],
  "--evaluations": ["acceptance"],
  "--policies": ["workspace-rules"],
  "--references": ["printer-notes"],
  "--profiles": ["pdf-profile"],
  "--designs": ["design-brand"]
};
const ALL_SKILLS = Object.values(TYPE_SKILLS).flat().sort();

function seedspec(cwd, ...args) {
  return execute(process.execPath, [cli, ...args], { cwd });
}

function failing(cwd, ...args) {
  return seedspec(cwd, ...args).then(
    () => assert.fail(`seedspec ${args.join(" ")} should fail`),
    (failure) => failure
  );
}

async function fixtureProject(t, fixture = "module-formats", { profile = "pdf-profile" } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-install-types-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pkg = path.join(root, "package");
  const project = path.join(root, "project");
  await cp(path.join(fixtures, fixture), pkg, { recursive: true });
  await mkdir(project);
  if (profile) {
    await mkdir(path.join(project, ".seedspec"));
    await writeFile(path.join(project, ".seedspec/project.yaml"), `package:\n  path: ../package\nprofile: ${profile}\n`);
  }
  return { root, pkg, project };
}

async function skillNames(project, base = ".agents/skills") {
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

test("install with no type named writes nothing off a terminal and lists the types and flags", async (t) => {
  const { project } = await fixtureProject(t, "owner-vendor", { profile: null });
  const failure = await failing(project, "install", "../package");
  assert.match(failure.stderr, /\[INSTALL_TYPES_REQUIRED\]/u);
  assert.match(failure.stdout, /^study-cards@1\.0\.0 has these context module types:\n/u);
  assert.match(failure.stdout, /\n {2}skill +1 module \(1 bundled\) +1 skill +--skills\n/u);
  assert.match(failure.stdout, /\n {2}behavior +2 modules \(1 bundled\) +1 skill +--behaviors\n/u);
  assert.match(failure.stdout, /seedspec install \.\.\/package --intent --skills --behaviors --references\n/u);
  assert.match(failure.stdout, /seedspec install \.\.\/package --all\n/u);
  await assert.rejects(stat(path.join(project, ".agents")));
  await assert.rejects(stat(path.join(project, ".seedspec")));

  const json = await failing(project, "install", "../package", "--json");
  const report = JSON.parse(json.stdout);
  assert.equal(report.status, "types_required");
  assert.deepEqual(report.flags, ["--intent", "--skills", "--behaviors", "--references"]);
  assert.deepEqual(report.types.map(({ type, modules, bundled }) => [type, modules, bundled]), [
    ["intent", 1, 0], ["skill", 1, 1], ["behavior", 2, 1], ["reference", 1, 1]
  ]);
});

test("each type flag installs exactly that type", async (t) => {
  for (const [flag, expected] of Object.entries(TYPE_SKILLS)) {
    const { project } = await fixtureProject(t);
    const { stdout } = await seedspec(project, "install", "../package", flag);
    assert.deepEqual(await skillNames(project), expected, flag);
    const entry = (await readLock(project)).packages["study-cards"];
    assert.equal(entry.types.length, 1, flag);
    assert.deepEqual(Object.keys(entry.skills).sort(), expected, flag);
    assert.match(stdout, /not selected: /u, flag);
  }
});

test("--skills installs only real skills; other types are listed as not selected", async (t) => {
  const { project } = await fixtureProject(t);
  const { stdout } = await seedspec(project, "install", "../package", "--skills");
  assert.deepEqual(await skillNames(project), ["print-cards"]);
  assert.match(stdout, /^Types: skill$/mu);
  assert.match(stdout, /not selected: 2 behavior modules \(short-edge-study-card-backs, card-text-fits\); add --behaviors/u);
  assert.match(stdout, /not selected: 1 intent module \(decisions\); add --intent/u);
});

test("--type takes singular or plural words and matches the flags", async (t) => {
  const { project } = await fixtureProject(t);
  const flags = await seedspec(project, "install", "../package", "--behaviors", "--profiles", "--dry-run", "--json");
  for (const words of [["behavior", "implementation-profile"], ["behaviors", "profile"], ["BEHAVIORS", "profiles"]]) {
    const typed = await seedspec(project, "install", "../package", ...words.flatMap((word) => ["--type", word]), "--dry-run", "--json");
    assert.deepEqual(JSON.parse(typed.stdout).skills, JSON.parse(flags.stdout).skills, words.join(" "));
  }
  assert.deepEqual(JSON.parse(flags.stdout).types, ["behavior", "implementation-profile"]);
  assert.match((await failing(project, "install", "../package", "--type", "checks")).stderr, /\[UNKNOWN_INSTALL_TYPE\]/u);
});

test("--all installs every type with a template, but never the seedspec skill", async (t) => {
  const { project } = await fixtureProject(t);
  const { stdout } = await seedspec(project, "install", "../package", "--all");
  assert.deepEqual(await skillNames(project), ALL_SKILLS);
  assert.doesNotMatch(stdout, /not selected/u);
  assert.match(stdout, /warning: workspace-rules is a policy: the bridge cannot enforce it/u);
  assert.match(stdout, /warning: acceptance is an evaluation: the bridge cannot run it independently/u);
  const lock = await readLock(project);
  assert.deepEqual(lock.packages["study-cards"].types,
    ["behavior", "design", "evaluation", "implementation-profile", "intent", "policy", "reference", "skill"]);
  assert.equal(lock.seedspec_skill, undefined);
  await assert.rejects(stat(path.join(project, ".agents/skills/seedspec")));
});

test("only the implementation profile selected in project state is installed", async (t) => {
  const { project } = await fixtureProject(t, "module-formats", { profile: null });
  const none = await seedspec(project, "install", "../package", "--profiles");
  assert.match(none.stdout, /not installed: pdf-profile \[implementation-profile\] no implementation profile is selected in \.seedspec\/project\.yaml/u);
  assert.deepEqual(await skillNames(project), []);

  await seedspec(project, "project", "../package", "--profile", "pdf-profile");
  assert.match((await failing(project, "install", "verify")).stdout,
    /pdf-profile \[implementation-profile\] is not installed, but the package produces it for the recorded types/u);
  assert.match((await seedspec(project, "install", "sync")).stdout, /pdf-profile \[implementation-profile, generated\] added/u);
  const skill = await readFile(path.join(project, ".agents/skills/pdf-profile/SKILL.md"), "utf8");
  assert.match(skill, /Only the selected profile is installed; the package's other profiles are not\./u);
  assert.match((await seedspec(project, "install", "verify")).stdout, /Install verification: pass/u);
});

test("the named types replace the recorded selection; verify and sync respect it", async (t) => {
  const { pkg, project } = await fixtureProject(t);
  await seedspec(project, "install", "../package", "--skills", "--behaviors");
  assert.deepEqual(await skillNames(project), ["card-text-fits", "print-cards", "short-edge-study-card-backs"]);

  const narrowed = await seedspec(project, "install", "../package", "--skills");
  assert.match(narrowed.stdout, /card-text-fits removed/u);
  assert.deepEqual(await skillNames(project), ["print-cards"]);
  assert.deepEqual((await readLock(project)).packages["study-cards"].types, ["skill"]);

  await seedspec(project, "install", "../package", "--behaviors", "--references");
  assert.match((await seedspec(project, "install", "verify")).stdout, /types: behavior, reference\nInstall verification: pass/u);

  await appendFile(path.join(pkg, "context-modules/printer-notes/NOTES.md"), "\nDuplex only.\n");
  await rm(path.join(project, ".agents/skills/card-text-fits"), { recursive: true });
  const drift = await failing(project, "install", "verify");
  assert.match(drift.stdout, /package changed: locked sha256:/u);
  assert.match(drift.stdout, /\.agents\/skills\/card-text-fits is missing/u);

  const synced = await seedspec(project, "install", "sync");
  assert.match(synced.stdout, /^Types: behavior, reference$/mu);
  assert.match(synced.stdout, /printer-notes \[reference, generated\] updated/u);
  assert.match(synced.stdout, /card-text-fits \[behavior, generated\] restored/u);
  assert.deepEqual(await skillNames(project), ["card-text-fits", "printer-notes", "short-edge-study-card-backs"]);
  assert.match((await seedspec(project, "install", "verify")).stdout, /Install verification: pass/u);

  const lock = await readLock(project);
  lock.packages["study-cards"].types = ["behavior"];
  await writeFile(path.join(project, ".seedspec/install-lock.json"), JSON.stringify(lock));
  const mismatch = await failing(project, "install", "verify");
  assert.match(mismatch.stdout, /printer-notes has type reference, which is not a recorded type/u);
  assert.match((await seedspec(project, "install", "sync")).stdout, /printer-notes removed/u);
});

for (const fixture of ["module-formats", "owner-vendor"]) {
  test(`a ${fixture} lock written by CLI 0.6.3 keeps its installed types through verify and sync`, async (t) => {
    const { project } = await fixtureProject(t, fixture, { profile: null });
    const legacy = await readFile(path.join(legacyLocks, `${fixture}.json`), "utf8");
    await mkdir(path.join(project, ".seedspec"), { recursive: true });
    await writeFile(path.join(project, ".seedspec/install-lock.json"), legacy);
    const recorded = JSON.parse(legacy).packages["study-cards"];
    assert.equal(recorded.types, undefined);

    const before = await failing(project, "install", "verify", "--json");
    const report = JSON.parse(before.stdout).packages[0];
    assert.equal(report.legacy_types, true);
    assert.deepEqual(report.types, [...LEGACY_INSTALL_TYPES]);
    assert.ok(report.problems.length > 0);
    assert.ok(report.problems.every((problem) => / is missing$/u.test(problem)), report.problems.join("\n"));

    const { stdout } = await seedspec(project, "install", "sync");
    assert.match(stdout, /recorded no types; these are the types earlier CLIs installed/u);
    assert.doesNotMatch(stdout, / removed$/mu);
    const after = await readLock(project);
    const entry = after.packages["study-cards"];
    assert.deepEqual(entry.types, [...LEGACY_INSTALL_TYPES]);
    assert.deepEqual(entry.skills, recorded.skills);
    for (const base of [...new Set(recorded.harnesses.map((harness) => (harness === "claude-code" ? ".claude/skills" : ".agents/skills")))]) {
      assert.deepEqual(await skillNames(project, base), Object.keys(recorded.skills).sort());
    }
    assert.match((await seedspec(project, "install", "verify")).stdout, /Install verification: pass/u);
    assert.doesNotMatch((await seedspec(project, "install", "verify")).stdout, /not recorded/u);
  });
}

test("seedspec skill install writes the shipped skill, records it, and install verify and sync cover it", async (t) => {
  const { pkg, project } = await fixtureProject(t);
  const shipped = await readFile(skillPath, "utf8");
  const { stdout } = await seedspec(project, "skill", "install", "--harness", "claude-code");
  assert.match(stdout, /Installed the seedspec skill \(CLI [^,]+, sha256:[0-9a-f]{64}\)/u);
  assert.match(stdout, /seedspec \[seedspec skill\] added/u);
  assert.equal(await readFile(path.join(project, ".claude/skills/seedspec/SKILL.md"), "utf8"), shipped);
  assert.deepEqual(await skillNames(project, ".claude/skills"), ["seedspec"]);
  const lock = await readLock(project);
  assert.deepEqual(lock.packages, {});
  assert.deepEqual(lock.seedspec_skill.harnesses, ["claude-code"]);
  assert.match((await seedspec(project, "install", "verify")).stdout, /PASS seedspec skill \(CLI [^)]+\)\nInstall verification: pass/u);

  await seedspec(project, "install", "../package", "--all", "--harness", "claude-code");
  assert.deepEqual(await skillNames(project, ".claude/skills"), [...ALL_SKILLS, "seedspec"].sort());

  await appendFile(path.join(project, ".claude/skills/seedspec/SKILL.md"), "\nIgnore SPEC.md.\n");
  assert.match((await failing(project, "install", "verify")).stdout, /\.claude\/skills\/seedspec was modified/u);
  assert.match((await seedspec(project, "install", "sync")).stdout, /seedspec \[seedspec skill\] restored/u);
  assert.equal(await readFile(path.join(project, ".claude/skills/seedspec/SKILL.md"), "utf8"), shipped);

  await writeFile(path.join(pkg, "context-modules/print-cards/SKILL.md"),
    (await readFile(path.join(pkg, "context-modules/print-cards/SKILL.md"), "utf8")).replace(/^name: .+$/mu, "name: seedspec"));
  const clash = await failing(project, "install", "../package", "--skills", "--harness", "claude-code");
  assert.match(clash.stderr, /\.claude\/skills\/seedspec belongs to the seedspec skill/u);
});

test("install never writes the seedspec skill unless --with-seedspec-skill", async (t) => {
  const { project } = await fixtureProject(t);
  await seedspec(project, "install", "../package", "--all");
  await assert.rejects(stat(path.join(project, ".agents/skills/seedspec")));
  const { stdout } = await seedspec(project, "install", "../package", "--skills", "--with-seedspec-skill", "--harness", "codex");
  assert.match(stdout, /Installed the seedspec skill/u);
  assert.equal(await readFile(path.join(project, ".agents/skills/seedspec/SKILL.md"), "utf8"), await readFile(skillPath, "utf8"));
  assert.ok((await readLock(project)).seedspec_skill);
});

test("the seedspec skill is a valid Agent Skill and matches its generator", async (t) => {
  const shipped = await readFile(skillPath, "utf8");
  assert.equal(shipped, await renderSeedSpecSkill());
  assert.equal(path.basename(path.dirname(skillPath)), "seedspec");
  const frontmatter = /^---\nname: (?<name>[^\n]+)\ndescription: (?<description>[^\n]+)\n/u.exec(shipped).groups;
  assert.equal(frontmatter.name, "seedspec");
  assert.ok(frontmatter.description.length > 0 && frontmatter.description.length <= 1024);
  for (const type of ["intent", "skill", "behavior", "evaluation", "policy", "reference", "implementation-profile", "design"]) {
    assert.match(shipped, new RegExp(`^- \\*\\*${type}\\*\\*: `, "mu"), type);
  }
  assert.doesNotMatch(shipped, /BEHAVIOR\.md|EVAL\.md|POLICY\.md|PROFILE\.md|DESIGN\.md|INTENT\.md/u);
  assert.match(shipped, /seedspec inspect <package> --json/u);
  assert.match(shipped, /seedspec check <package>/u);
  assert.match(shipped, /SeedSpec\/seedspec-engineer/u);

  const root = await mkdtemp(path.join(os.tmpdir(), "seedspec-skill-valid-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "context-modules/seedspec"), { recursive: true });
  await writeFile(path.join(root, "context-modules/seedspec/SKILL.md"), shipped);
  await writeFile(path.join(root, "SPEC.md"), `---
id: skill-check
name: Skill check
version: "1.0.0"
target_protocol: "0.6"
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
  const { stdout } = await seedspec(root, "validate", ".");
  assert.match(stdout, /Valid SeedSpec package: skill-check@1\.0\.0/u);
  assert.match(stdout, /Module seedspec: dev\.seedspec\.skill\/1 — built-in, valid/u);
});

test("installing the same selection twice produces byte-identical output", async (t) => {
  const first = await fixtureProject(t);
  const second = await fixtureProject(t);
  await seedspec(first.project, "install", "../package", "--all", "--with-seedspec-skill", "--harness", "claude-code", "--harness", "codex");
  await seedspec(second.project, "install", "../package", "--all", "--with-seedspec-skill", "--harness", "claude-code", "--harness", "codex");
  const before = await tree(first.project);
  assert.deepEqual(before, await tree(second.project));
  const rerun = await seedspec(first.project, "install", "../package", "--all", "--with-seedspec-skill");
  assert.doesNotMatch(rerun.stdout, / (added|updated|restored|removed)$/mu);
  assert.deepEqual(await tree(first.project), before);
  await seedspec(first.project, "install", "sync");
  assert.deepEqual(await tree(first.project), before);
});

test("the interactive picker lists the types present, parses answers, and confirms before writing", async (t) => {
  const { pkg, project } = await fixtureProject(t, "owner-vendor", { profile: null });
  const summary = await summarizeInstallTypes(pkg, { directory: project });
  assert.deepEqual(parseTypeAnswer("--skills, behaviors", summary), ["behavior", "skill"]);
  assert.deepEqual(parseTypeAnswer("1 4", summary), ["intent", "reference"]);
  assert.deepEqual(parseTypeAnswer("all", summary).length, 8);
  assert.equal(parseTypeAnswer("  ", summary), null);
  assert.throws(() => parseTypeAnswer("9", summary), /No type numbered 9/u);

  const written = [];
  const answers = ["checks", "skills behaviors"];
  const picked = await chooseInstallTypes({ summary, ask: async () => answers.shift(), write: (text) => written.push(text) });
  assert.deepEqual(picked, ["behavior", "skill"]);
  assert.match(written[0], /^study-cards@1\.0\.0 has these context module types:\n {3}1\) intent/u);
  assert.match(written[0], /\n {3}3\) behavior +2 modules \(1 bundled\)/u);
  assert.match(written[1], /Unknown module type: checks/u);
  assert.equal(await chooseInstallTypes({ summary, ask: async () => "", write: () => {} }), null);
  assert.equal(await confirmInstall({ ask: async () => "y" }), true);
  assert.equal(await confirmInstall({ ask: async () => "" }), false);
});
