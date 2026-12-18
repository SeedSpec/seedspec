import { chmod, lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { SeedSpecError } from "./errors.js";
import { pathExists } from "./files.js";
import { computeFileSetDigest, lexicalCompare } from "./integrity.js";
import { validatePackage } from "./validate.js";

export const INSTALL_LOCK_FILE = ".seedspec/install-lock.json";
export const INSTALL_LOCK_VERSION = 1;
export const INSTALL_HARNESSES = Object.freeze({
  "claude-code": ".claude/skills",
  codex: ".agents/skills",
  agents: ".agents/skills"
});
export const DEFAULT_INSTALL_HARNESSES = Object.freeze(["agents"]);

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const SKILL_NAME_MAX = 64;
const SKILL_DESCRIPTION_MAX = 1024;
const SKILL_COMPATIBILITY_MAX = 500;
const JUDGE_CONFIGURATION = /\b(?:clef|noul|decision model)\b|^\s*(?:```|~~~)\s*(?:clef-)?judge\b/imu;
const BUILDER_STAGES = new Set(["implementation", "verification"]);
const BEFORE_YOU_DELIVER = "Produce the deliverable, then look at the result itself (render it, open it, run it) "
  + "and check each item above against what you see. Do not report a check you did not do.";
const STRENGTH_LINES = {
  must: "**Strength:** must. The project owner requires this.",
  should: "**Strength:** should. The project owner recommends this; if the result does not meet it, say so.",
  may: "**Strength:** may. Optional guidance."
};
const NOT_INSTALLED = {
  intent: "intent is always-on context; this bridge installs skills only",
  evaluation: "evaluation checks belong to an independent runner, not the builder",
  policy: "policy needs always-on rules or OS controls, not an on-demand skill",
  "implementation-profile": "implementation profiles are selected as project state"
};

function installError(message, code, details) {
  return new SeedSpecError(message, { code, details });
}

function splitFrontmatter(text, label) {
  const normalized = text.replace(/^\uFEFF/u, "").replace(/\r\n/gu, "\n");
  const match = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/u.exec(normalized);
  if (!match) return { frontmatter: null, body: normalized };
  let data;
  try {
    data = YAML.parse(match[1], { uniqueKeys: true });
  } catch (error) {
    throw installError(`${label} frontmatter is not valid YAML: ${error.message}`, "INVALID_MODULE_FRONTMATTER");
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw installError(`${label} frontmatter must be a YAML mapping`, "INVALID_MODULE_FRONTMATTER");
  }
  return { frontmatter: data, body: normalized.slice(match[0].length) };
}

function markdownSections(body) {
  const sections = [];
  const preamble = [];
  let current = null;
  let fence = null;
  for (const line of body.split("\n")) {
    const marker = /^\s*(```|~~~)/u.exec(line);
    if (marker) fence = fence === null ? marker[1] : (fence === marker[1] ? null : fence);
    const heading = fence === null ? /^##\s+(.+?)\s*#*\s*$/u.exec(line) : null;
    if (heading) {
      current = { name: heading[1], lines: [] };
      sections.push(current);
      continue;
    }
    (current ? current.lines : preamble).push(line);
  }
  const title = /^#\s+(.+?)\s*$/mu.exec(preamble.join("\n"))?.[1] ?? null;
  return {
    title,
    get: (name) => sections.find((section) => section.name.toLowerCase() === name.toLowerCase())
      ?.lines.join("\n").trim() ?? ""
  };
}

function skillNameProblems(name) {
  if (typeof name !== "string" || name.length === 0) return ["name must be a nonempty string"];
  const problems = [];
  if (name.length > SKILL_NAME_MAX) problems.push(`name is longer than ${SKILL_NAME_MAX} characters`);
  if (!SKILL_NAME.test(name)) {
    problems.push("name must use lowercase a-z, 0-9, and single hyphens, and must not start or end with a hyphen");
  }
  return problems;
}

function skillNameFor(value, label) {
  const name = String(value).replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "");
  const problems = skillNameProblems(name);
  if (problems.length > 0) {
    throw installError(`${label} cannot become a skill name: ${problems.join("; ")}`, "INVALID_SKILL_NAME");
  }
  return name;
}

function assertSkillFrontmatter(frontmatter, label) {
  const problems = skillNameProblems(frontmatter.name);
  const description = frontmatter.description;
  if (typeof description !== "string" || description.trim().length === 0) {
    problems.push("description must be a nonempty string");
  } else if (description.length > SKILL_DESCRIPTION_MAX) {
    problems.push(`description is longer than ${SKILL_DESCRIPTION_MAX} characters`);
  }
  const compatibility = frontmatter.compatibility;
  if (compatibility !== undefined && (typeof compatibility !== "string"
    || compatibility.length === 0 || compatibility.length > SKILL_COMPATIBILITY_MAX)) {
    problems.push(`compatibility must be 1-${SKILL_COMPATIBILITY_MAX} characters`);
  }
  const metadata = frontmatter.metadata;
  if (metadata !== undefined && (metadata === null || typeof metadata !== "object" || Array.isArray(metadata)
    || Object.values(metadata).some((value) => typeof value !== "string"))) {
    problems.push("metadata must map string keys to string values");
  }
  if (problems.length > 0) {
    throw installError(`${label} is not a valid Agent Skill`, "INVALID_SKILL", problems);
  }
}

function skillMarkdown(frontmatter, body) {
  return `---\n${YAML.stringify(frontmatter, { lineWidth: 0 })}---\n\n${body.trim()}\n`;
}

function provenance(record, module, type) {
  return {
    "seedspec-package": `${record.manifest.id}@${record.manifest.version}`,
    "seedspec-module": module.id,
    "seedspec-type": type
  };
}

async function collectModuleFiles(root, current = root, files = []) {
  const entries = (await readdir(current, { withFileTypes: true }))
    .sort((left, right) => lexicalCompare(left.name, right.name));
  for (const entry of entries) {
    const absolutePath = path.join(current, entry.name);
    const relativePath = path.relative(root, absolutePath).split(path.sep).join("/");
    const info = await lstat(absolutePath);
    if (info.isSymbolicLink()) {
      throw installError(`Context modules must not contain symbolic links: ${relativePath}`, "UNSAFE_PACKAGE_CONTENT");
    }
    if (info.isDirectory()) {
      await collectModuleFiles(root, absolutePath, files);
    } else if (info.isFile()) {
      files.push({ relativePath, content: await readFile(absolutePath), mode: info.mode & 0o777 });
    }
  }
  return files;
}

async function loadModule(record, module) {
  if (typeof module.inline === "string") {
    return { text: module.inline, entryName: null, ownFolder: false, companions: [] };
  }
  const contextRoot = path.join(record.root, "context-modules");
  const entry = path.join(record.root, ...module.path.split("/"));
  const moduleRoot = path.dirname(entry);
  const ownFolder = moduleRoot !== contextRoot;
  const text = (await readFile(entry, "utf8"));
  const entryName = path.relative(moduleRoot, entry).split(path.sep).join("/");
  const companions = ownFolder
    ? (await collectModuleFiles(moduleRoot)).filter((file) => file.relativePath !== entryName)
    : [];
  return { text, entryName, ownFolder, companions };
}

function moduleLabel(module) {
  return `Context module ${module.id} (${module.type})`;
}

async function buildSkillModule(record, module) {
  const label = moduleLabel(module);
  const loaded = await loadModule(record, module);
  if (!loaded.ownFolder && loaded.entryName !== null) {
    throw installError(`${label} must live in its own folder under context-modules/`, "INVALID_CONTEXT_MODULE_PATH");
  }
  const notes = [];
  let { frontmatter } = splitFrontmatter(loaded.text, label);
  let text = loaded.text;
  if (frontmatter === null) {
    frontmatter = { name: skillNameFor(module.id, label), description: module.description };
    text = skillMarkdown(frontmatter, loaded.text);
    notes.push("SKILL.md had no frontmatter; name and description come from the module declaration");
  }
  assertSkillFrontmatter(frontmatter, label);
  return {
    name: frontmatter.name,
    module: module.id,
    type: "skill",
    kind: "copied",
    notes,
    files: [{ relativePath: "SKILL.md", content: Buffer.from(text, "utf8"), mode: 0o644 }, ...loaded.companions]
  };
}

async function buildBehaviorSkill(record, module) {
  const label = moduleLabel(module);
  const loaded = await loadModule(record, module);
  const { frontmatter, body } = splitFrontmatter(loaded.text, label);
  const metadata = frontmatter ?? {};
  const name = typeof metadata.name === "string" && skillNameProblems(metadata.name).length === 0
    ? metadata.name
    : skillNameFor(module.id, label);
  const description = String(metadata["skill-description"] ?? metadata.description ?? module.description).trim();
  const sections = markdownSections(body);
  const outcome = sections.get("Outcome");
  const recovery = sections.get("Recovery");
  const structured = outcome.length > 0 && recovery.length > 0;
  const strength = metadata.strength ?? "must";
  const lines = [`# ${sections.title ?? metadata.name ?? module.id}`, ""];
  const appliesWhen = metadata["applies-when"] ? String(metadata["applies-when"]).trim() : "";
  const notWhen = metadata["not-when"] ? String(metadata["not-when"]).trim() : "";
  if (appliesWhen) lines.push(`**Applies when:** ${appliesWhen}`, "");
  if (notWhen) lines.push(`**Not when:** ${notWhen}`, "");
  if (appliesWhen || notWhen) lines.push("If the task does not match, this skill does not apply.", "");
  if (STRENGTH_LINES[strength]) lines.push(STRENGTH_LINES[strength], "");
  lines.push("## What must be true", "", structured ? outcome : body.replace(/^#\s+.+\n/mu, "").trim(), "");
  lines.push("## Before you deliver", "", BEFORE_YOU_DELIVER, "");
  const citation = typeof metadata.source === "string" && metadata.source.trim() ? metadata.source.trim() : name;
  lines.push(
    `When your delivery notes give a reason that comes from this rule, cite it as \`${citation}: owner: "<quote>"\`, `
      + "quoting the words above.",
    ""
  );
  if (structured) lines.push("## If something is wrong", "", recovery, "");
  const knownFailures = sections.get("Known failures");
  if (knownFailures) lines.push("## Common mistakes", "", knownFailures, "");
  const generated = lines.join("\n");
  if (JUDGE_CONFIGURATION.test(generated) || JUDGE_CONFIGURATION.test(description)) {
    return {
      skipped: {
        module: module.id,
        type: module.type,
        reason: "generated skill would expose judge configuration; keep judge wording in the Judge section"
      }
    };
  }
  const notes = structured ? [] : ["no ## Outcome and ## Recovery sections; the whole body is used as the rules"];
  const skillFrontmatter = { name, description, metadata: provenance(record, module, "behavior") };
  assertSkillFrontmatter(skillFrontmatter, label);
  return {
    name,
    module: module.id,
    type: "behavior",
    kind: "generated",
    notes,
    files: [{ relativePath: "SKILL.md", content: Buffer.from(skillMarkdown(skillFrontmatter, generated), "utf8"), mode: 0o644 }]
  };
}

function companionsWithoutSkill(companions, label) {
  if (companions.some((file) => file.relativePath === "SKILL.md")) {
    throw installError(`${label} has a SKILL.md beside its entrypoint; declare it as a skill module instead`, "SKILL_NAME_COLLISION");
  }
  return companions;
}

async function buildReferenceSkill(record, module) {
  const label = moduleLabel(module);
  const loaded = await loadModule(record, module);
  const { frontmatter, body } = splitFrontmatter(loaded.text, label);
  const metadata = frontmatter ?? {};
  const name = skillNameFor(module.id, label);
  const description = String(metadata.description ?? module.description).trim();
  const header = `> Reference from the ${record.manifest.name} SeedSpec (${record.manifest.id}@${record.manifest.version}). `
    + "Use it for facts and examples. When it conflicts with the current request or SPEC.md, follow those.";
  const skillFrontmatter = { name, description, metadata: provenance(record, module, "reference") };
  assertSkillFrontmatter(skillFrontmatter, label);
  return {
    name,
    module: module.id,
    type: "reference",
    kind: "generated",
    notes: [],
    files: [
      { relativePath: "SKILL.md", content: Buffer.from(skillMarkdown(skillFrontmatter, `${header}\n\n${body.trim()}`), "utf8"), mode: 0o644 },
      ...companionsWithoutSkill(loaded.companions, label)
    ]
  };
}

async function buildDesignSkill(record, module) {
  const label = moduleLabel(module);
  const loaded = await loadModule(record, module);
  const { frontmatter, body } = splitFrontmatter(loaded.text, label);
  const metadata = frontmatter ?? {};
  const name = skillNameFor(`design-${metadata.name ?? module.id}`, label);
  const sections = markdownSections(body);
  const content = body.trim();
  const tokenFiles = loaded.companions.some((file) => file.relativePath.endsWith(".tokens.json"));
  const lines = [
    `# ${sections.title ?? metadata.name ?? module.id} design values`,
    "",
    `> Design values from the ${record.manifest.name} SeedSpec (${record.manifest.id}@${record.manifest.version}).`,
    "",
    "Compile these values into the project's theme (for example CSS custom properties, a Tailwind theme, "
      + "or the platform's theme file) and use the theme everywhere. Use each value exactly; "
      + "do not retype, round, or approximate it."
      + (tokenFiles
        ? " The token files under this skill are the source values; the values table below is generated from them."
        : ""),
    "",
    sections.title ? content.replace(/^#\s+.+$/mu, "").trim() : content
  ];
  const description = String(metadata.description ?? module.description).trim()
    + " Use before writing or changing styles, themes, or UI.";
  const skillFrontmatter = { name, description, metadata: provenance(record, module, "design") };
  assertSkillFrontmatter(skillFrontmatter, label);
  return {
    name,
    module: module.id,
    type: "design",
    kind: "generated",
    notes: [],
    files: [
      { relativePath: "SKILL.md", content: Buffer.from(skillMarkdown(skillFrontmatter, lines.join("\n")), "utf8"), mode: 0o644 },
      ...companionsWithoutSkill(loaded.companions, label)
    ]
  };
}

export async function planInstall(record) {
  const skills = [];
  const skipped = [];
  for (const module of record.manifest.context_modules ?? []) {
    const stages = module.applies_to?.stages;
    if (stages && !stages.some((stage) => BUILDER_STAGES.has(stage))) {
      skipped.push({ module: module.id, type: module.type, reason: `applies only to ${stages.join(", ")}` });
      continue;
    }
    let built;
    if (module.type === "skill") built = await buildSkillModule(record, module);
    else if (module.type === "design") built = await buildDesignSkill(record, module);
    else if (module.type === "behavior") built = await buildBehaviorSkill(record, module);
    else if (module.type === "reference") built = await buildReferenceSkill(record, module);
    else {
      skipped.push({
        module: module.id,
        type: module.type,
        reason: NOT_INSTALLED[module.type] ?? `no skill mapping for type ${module.type}`
      });
      continue;
    }
    if (built.skipped) {
      skipped.push(built.skipped);
      continue;
    }
    const clash = skills.find((skill) => skill.name === built.name);
    if (clash) {
      throw installError(
        `Context modules ${clash.module} and ${built.module} both install the skill ${built.name}`,
        "SKILL_NAME_COLLISION"
      );
    }
    built.digest = computeFileSetDigest(built.files);
    skills.push(built);
  }
  return {
    package: {
      id: record.manifest.id,
      name: record.manifest.name,
      version: record.manifest.version,
      digest: record.digest
    },
    skills,
    skipped
  };
}

function harnessDirectories(harnesses) {
  const unknown = harnesses.filter((harness) => !Object.hasOwn(INSTALL_HARNESSES, harness));
  if (unknown.length > 0) {
    throw installError(
      `Unknown harness: ${unknown.join(", ")} (supported: ${Object.keys(INSTALL_HARNESSES).join(", ")})`,
      "UNKNOWN_HARNESS"
    );
  }
  return [...new Set(harnesses.map((harness) => INSTALL_HARNESSES[harness]))];
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
  }
  return value;
}

export async function readInstallLock(directory) {
  const file = path.join(directory, INSTALL_LOCK_FILE);
  if (!(await pathExists(file))) return { install_lock_version: INSTALL_LOCK_VERSION, packages: {} };
  let lock;
  try {
    lock = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw installError(`${INSTALL_LOCK_FILE} is not valid JSON: ${error.message}`, "INVALID_INSTALL_LOCK");
  }
  if (lock?.install_lock_version !== INSTALL_LOCK_VERSION || typeof lock.packages !== "object" || lock.packages === null) {
    throw installError(
      `${INSTALL_LOCK_FILE} is not a version ${INSTALL_LOCK_VERSION} install lock`,
      "INVALID_INSTALL_LOCK"
    );
  }
  return lock;
}

async function writeSkill(target, files) {
  await rm(target, { recursive: true, force: true });
  for (const file of files) {
    const destination = path.join(target, ...file.relativePath.split("/"));
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, file.content);
    await chmod(destination, file.mode || 0o644);
  }
}

function owners(lock, exceptId) {
  const owned = new Map();
  for (const [id, entry] of Object.entries(lock.packages)) {
    if (id === exceptId) continue;
    for (const directory of harnessDirectories(entry.harnesses ?? [])) {
      for (const name of Object.keys(entry.skills ?? {})) owned.set(`${directory}/${name}`, id);
    }
  }
  return owned;
}

function sourceFor(directory, input) {
  const relative = path.relative(directory, path.resolve(input)).split(path.sep).join("/");
  return relative === "" ? "." : relative;
}

export async function installPackage(input, {
  directory = process.cwd(),
  harnesses = [],
  force = false,
  dryRun = false
} = {}) {
  if (typeof input !== "string" || input === "-") {
    throw installError("seedspec install requires a package directory or SPEC.md path, not stdin", "INVALID_ARGUMENTS");
  }
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  const record = await validatePackage(input);
  const plan = await planInstall(record);
  const previous = lock.packages[plan.package.id];
  const selected = harnesses.length > 0
    ? harnesses
    : (previous?.harnesses?.length ? previous.harnesses : [...DEFAULT_INSTALL_HARNESSES]);
  const harnessList = [...new Set([...(previous?.harnesses ?? []), ...selected])].sort();
  const directories = harnessDirectories(harnessList);
  const previousSkills = previous?.skills ?? {};
  const changes = plan.skills.map((skill) => ({
    name: skill.name,
    change: !previousSkills[skill.name]
      ? "added"
      : previousSkills[skill.name].digest === skill.digest ? "unchanged" : "updated"
  }));
  for (const entry of changes.filter((change) => change.change === "unchanged")) {
    const digest = previousSkills[entry.name].digest;
    for (const base of directories) {
      if (await installedDigest(path.join(projectDirectory, base, entry.name)) !== digest) entry.change = "restored";
    }
  }
  const removed = Object.keys(previousSkills).filter((name) => !plan.skills.some((skill) => skill.name === name));
  changes.push(...removed.map((name) => ({ name, change: "removed" })));

  const taken = owners(lock, plan.package.id);
  const conflicts = [];
  for (const base of directories) {
    for (const skill of plan.skills) {
      const key = `${base}/${skill.name}`;
      if (taken.has(key)) {
        conflicts.push(`${key} belongs to ${taken.get(key)}`);
      } else if (!force && !previousSkills[skill.name] && await pathExists(path.join(projectDirectory, base, skill.name))) {
        conflicts.push(`${key} already exists and is not recorded in ${INSTALL_LOCK_FILE} (use --force to replace it)`);
      }
    }
  }
  if (conflicts.length > 0) {
    throw installError("Install would overwrite skills it does not own", "SKILL_EXISTS", conflicts);
  }

  const result = {
    package: { ...plan.package, source: sourceFor(projectDirectory, input) },
    directory: projectDirectory,
    harnesses: harnessList,
    directories,
    lock: path.join(projectDirectory, INSTALL_LOCK_FILE),
    dry_run: dryRun,
    skills: plan.skills.map(({ name, module, type, kind, digest, notes }) => ({ name, module, type, kind, digest, notes })),
    skipped: plan.skipped,
    changes
  };
  if (dryRun) return result;

  for (const base of directories) {
    for (const skill of plan.skills) await writeSkill(path.join(projectDirectory, base, skill.name), skill.files);
    for (const name of removed) await rm(path.join(projectDirectory, base, name), { recursive: true, force: true });
  }
  lock.packages[plan.package.id] = {
    version: plan.package.version,
    digest: plan.package.digest,
    source: result.package.source,
    harnesses: harnessList,
    skills: Object.fromEntries(plan.skills.map((skill) => [skill.name, {
      module: skill.module,
      type: skill.type,
      kind: skill.kind,
      digest: skill.digest
    }])),
    skipped: plan.skipped
  };
  await mkdir(path.dirname(result.lock), { recursive: true });
  await writeFile(result.lock, `${JSON.stringify(sortKeys(lock), null, 2)}\n`, "utf8");
  return result;
}

async function installedDigest(target) {
  if (!(await pathExists(target))) return null;
  try {
    return computeFileSetDigest(await collectModuleFiles(target));
  } catch {
    return null;
  }
}

export async function verifyInstall({ directory = process.cwd() } = {}) {
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  const packages = [];
  for (const [id, entry] of Object.entries(lock.packages)) {
    const problems = [];
    try {
      const record = await validatePackage(path.resolve(projectDirectory, entry.source));
      if (record.manifest.id !== id) problems.push(`package at ${entry.source} is now ${record.manifest.id}`);
      if (record.digest !== entry.digest) {
        problems.push(`package changed: locked ${entry.digest}; now ${record.digest} (run seedspec install sync)`);
      }
    } catch (error) {
      problems.push(`package at ${entry.source} no longer validates: ${error.message}`);
    }
    for (const base of harnessDirectories(entry.harnesses ?? [])) {
      for (const [name, skill] of Object.entries(entry.skills ?? {})) {
        const target = path.join(projectDirectory, base, name);
        if (!(await pathExists(target))) {
          problems.push(`${base}/${name} is missing`);
          continue;
        }
        const digest = await installedDigest(target);
        if (digest === null) problems.push(`${base}/${name} cannot be read as a skill folder (symbolic link or unreadable file)`);
        else if (digest !== skill.digest) problems.push(`${base}/${name} was modified: locked ${skill.digest}; now ${digest}`);
      }
    }
    packages.push({ id, version: entry.version, source: entry.source, status: problems.length ? "fail" : "pass", problems });
  }
  return {
    status: packages.every((entry) => entry.status === "pass") ? "pass" : "fail",
    lock: path.join(projectDirectory, INSTALL_LOCK_FILE),
    packages
  };
}

export async function syncInstall({ directory = process.cwd(), dryRun = false } = {}) {
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  const results = [];
  for (const entry of Object.values(lock.packages)) {
    results.push(await installPackage(path.resolve(projectDirectory, entry.source), {
      directory: projectDirectory,
      harnesses: entry.harnesses,
      dryRun
    }));
  }
  return { lock: path.join(projectDirectory, INSTALL_LOCK_FILE), dry_run: dryRun, packages: results };
}

export function formatInstall(result) {
  const lines = [
    `${result.dry_run ? "Would install" : "Installed"} ${result.package.id}@${result.package.version} (${result.package.digest})`,
    `Harnesses: ${result.harnesses.join(", ")} -> ${result.directories.join(", ")}`
  ];
  for (const skill of result.skills) {
    const change = result.changes.find((entry) => entry.name === skill.name)?.change;
    lines.push(`  ${skill.name} [${skill.type}, ${skill.kind}] ${change}`);
    for (const note of skill.notes) lines.push(`    note: ${note}`);
  }
  for (const entry of result.changes.filter((change) => change.change === "removed")) {
    lines.push(`  ${entry.name} removed`);
  }
  for (const entry of result.skipped) lines.push(`  not installed: ${entry.module} [${entry.type}] ${entry.reason}`);
  if (!result.dry_run) lines.push(`Lock: ${result.lock}`);
  return lines.join("\n");
}

export function formatInstallVerification(report) {
  if (report.packages.length === 0) return `No packages recorded in ${report.lock}`;
  const lines = [];
  for (const entry of report.packages) {
    lines.push(`${entry.status.toUpperCase()} ${entry.id}@${entry.version} (${entry.source})`);
    for (const problem of entry.problems) lines.push(`  - ${problem}`);
  }
  lines.push(`Install verification: ${report.status}`);
  return lines.join("\n");
}
