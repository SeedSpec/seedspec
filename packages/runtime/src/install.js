import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { SeedSpecError } from "./errors.js";
import { pathExists } from "./files.js";
import { computeFileSetDigest, lexicalCompare } from "./integrity.js";
import { collectFolderFiles, collectModules, findModule, loadModuleContent } from "./module-tree.js";
import { DEFAULT_PROJECT_FILE, loadProject } from "./project.js";
import { validatePackage } from "./validate.js";

export const INSTALL_LOCK_FILE = ".seedspec/install-lock.json";
export const INSTALL_LOCK_VERSION = 1;
export const INSTALL_HARNESSES = Object.freeze({
  "claude-code": ".claude/skills",
  codex: ".agents/skills",
  agents: ".agents/skills"
});
export const DEFAULT_INSTALL_HARNESSES = Object.freeze(["agents"]);
export const SEEDSPEC_SKILL_NAME = "seedspec";

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const SKILL_NAME_MAX = 64;
const SKILL_DESCRIPTION_MAX = 1024;
const SKILL_COMPATIBILITY_MAX = 500;
const SEEDSPEC_SKILL_OWNER = "the seedspec skill (seedspec skill install --seedspec)";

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

function skillNameProblems(name) {
  if (typeof name !== "string" || name.length === 0) return ["name must be a nonempty string"];
  const problems = [];
  if (name.length > SKILL_NAME_MAX) problems.push(`name is longer than ${SKILL_NAME_MAX} characters`);
  if (!SKILL_NAME.test(name)) {
    problems.push("name must use lowercase a-z, 0-9, and single hyphens, and must not start or end with a hyphen");
  }
  return problems;
}

function slug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "");
}

function skillNameFor(value, label) {
  const name = slug(value);
  const problems = skillNameProblems(name);
  if (problems.length > 0) {
    throw installError(`${label} cannot become a skill name: ${problems.join("; ")}`, "INVALID_SKILL_NAME");
  }
  return name;
}

function validSkillName(value) {
  return typeof value === "string" && skillNameProblems(value).length === 0;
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

function descriptionFor(value, notes) {
  const description = String(value).trim();
  if (description.length <= SKILL_DESCRIPTION_MAX) return description;
  notes.push(`description shortened to ${SKILL_DESCRIPTION_MAX} characters`);
  return description.slice(0, SKILL_DESCRIPTION_MAX);
}

// A skill module is copied as it is. Skills that validation accepts
// leniently are normalized so the copy is always a valid Agent Skill.
async function buildSkill(entry) {
  const { module, record, package: vendorId } = entry;
  const label = `Context module ${entry.ref} (skill)`;
  const loaded = await loadModuleContent(record, module);
  const notes = [];
  if (!loaded.ownFolder && loaded.entryName !== null) {
    notes.push("SKILL.md is not in its own folder; it was copied without the files beside it");
  }
  const { frontmatter, body } = splitFrontmatter(loaded.text, label);
  const normalized = { ...(frontmatter ?? {}) };
  if (frontmatter === null) {
    notes.push("SKILL.md had no frontmatter; name and description come from the module declaration");
  }
  let base = normalized.name;
  if (!validSkillName(base)) {
    base = typeof base === "string" && validSkillName(slug(base)) ? slug(base) : skillNameFor(module.id, label);
    if (normalized.name !== undefined) notes.push(`name ${JSON.stringify(normalized.name)} normalized to ${base}`);
  }
  normalized.name = vendorId ? skillNameFor(`${slug(vendorId)}-${base}`, `Bundled package ${vendorId}`) : base;
  if (typeof normalized.description !== "string" || normalized.description.trim() === "") {
    if (frontmatter !== null) notes.push("description comes from the module declaration");
    normalized.description = module.description;
  }
  normalized.description = descriptionFor(normalized.description, notes);
  const { compatibility } = normalized;
  if (compatibility !== undefined && (typeof compatibility !== "string"
    || compatibility.length === 0 || compatibility.length > SKILL_COMPATIBILITY_MAX)) {
    delete normalized.compatibility;
    notes.push("compatibility dropped: it must be 1-500 characters");
  }
  const { metadata } = normalized;
  if (metadata !== undefined) {
    if (metadata === null || typeof metadata !== "object" || Array.isArray(metadata)) {
      delete normalized.metadata;
      notes.push("metadata dropped: it must be a mapping");
    } else if (Object.values(metadata).some((value) => typeof value !== "string")) {
      normalized.metadata = Object.fromEntries(Object.entries(metadata).map(([key, value]) => [
        key,
        typeof value === "string" ? value : JSON.stringify(value)
      ]));
      notes.push("metadata values converted to strings");
    }
  }
  if (normalized.name !== base) notes.push(`installed as ${normalized.name} (bundled package prefix)`);
  assertSkillFrontmatter(normalized, label);
  const unchanged = frontmatter !== null && notes.every((note) => note.startsWith("SKILL.md is not in its own folder"));
  const files = [
    unchanged
      ? { relativePath: "SKILL.md", content: Buffer.from(loaded.text, "utf8"), mode: 0o644 }
      : { relativePath: "SKILL.md", content: Buffer.from(skillMarkdown(normalized, body), "utf8"), mode: 0o644 },
    ...loaded.companions
  ];
  return {
    name: normalized.name,
    ref: entry.ref,
    module: module.id,
    type: "skill",
    kind: "copied",
    notes,
    files,
    digest: computeFileSetDigest(files),
    ...(vendorId ? { package: vendorId } : {})
  };
}

function ownerOverrides(record) {
  const overrides = new Map();
  for (const format of record.moduleFormats ?? []) {
    for (const override of format.overrides ?? []) {
      overrides.set(override.module, String(override.reason ?? "").trim());
    }
  }
  return overrides;
}

function refusal(entry, overrides) {
  if (entry.module.type !== "skill") {
    return `${entry.ref} is a ${entry.module.type} module; only skill modules install as skills `
      + "(read it with seedspec module show)";
  }
  if (entry.package && overrides.has(`${entry.package}/${entry.module.id}`)) {
    const reason = overrides.get(`${entry.package}/${entry.module.id}`);
    return `${entry.ref} is overridden by the owner${reason ? `: ${reason}` : ""}`;
  }
  if (entry.optional_disabled) {
    return `${entry.ref} is in an optional bundled package not enabled in ${DEFAULT_PROJECT_FILE}`;
  }
  return null;
}

async function projectState(projectDirectory) {
  const file = path.join(projectDirectory, DEFAULT_PROJECT_FILE);
  if (!(await pathExists(file))) return { optionalPackages: [] };
  return { optionalPackages: (await loadProject(file)).optional_packages };
}

// The skill modules of a package tree: which can be installed and which are
// refused (overridden by the owner, or in an optional package that is off).
export async function packageSkills(record, { optionalPackages = [] } = {}) {
  const overrides = ownerOverrides(record);
  const available = [];
  const refused = [];
  for (const entry of collectModules(record, { optionalPackages })) {
    if (entry.module.type !== "skill") continue;
    const reason = refusal(entry, overrides);
    const summary = {
      ref: entry.ref,
      module: entry.module.id,
      description: entry.module.description,
      ...(entry.package ? { package: entry.package } : {})
    };
    if (reason) refused.push({ ...summary, reason });
    else available.push(summary);
  }
  return { available, refused };
}

export async function planSkills(record, { refs = null, optionalPackages = [] } = {}) {
  const entries = collectModules(record, { optionalPackages });
  const overrides = ownerOverrides(record);
  const chosen = [];
  const refused = [];
  const skipped = [];
  if (refs === null) {
    for (const entry of entries.filter((candidate) => candidate.module.type === "skill")) {
      const reason = refusal(entry, overrides);
      if (reason) skipped.push({ ref: entry.ref, reason });
      else chosen.push(entry);
    }
  } else {
    for (const ref of [...new Set(refs)]) {
      const entry = findModule(entries, ref);
      if (!entry) {
        refused.push(`${ref} is not a context module of ${record.manifest.id} (list them with seedspec skill list <package>)`);
        continue;
      }
      const reason = refusal(entry, overrides);
      if (reason) refused.push(reason);
      else if (!chosen.includes(entry)) chosen.push(entry);
    }
  }
  if (refused.length > 0) {
    throw installError("Only skill modules the owner allows can be installed", "SKILL_REFUSED", refused);
  }
  const skills = [];
  for (const entry of chosen) {
    const built = await buildSkill(entry);
    const clash = skills.find((skill) => skill.name === built.name);
    if (clash) {
      throw installError(`Context modules ${clash.ref} and ${built.ref} both install the skill ${built.name}`, "SKILL_NAME_COLLISION");
    }
    skills.push(built);
  }
  return {
    package: {
      id: record.manifest.id,
      name: record.manifest.name,
      version: record.manifest.version,
      digest: record.digest
    },
    bundled: [...new Set(skills.filter((skill) => skill.package).map((skill) => skill.package))].sort(lexicalCompare),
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
    throw installError(`${INSTALL_LOCK_FILE} is not a version ${INSTALL_LOCK_VERSION} install lock`, "INVALID_INSTALL_LOCK");
  }
  return lock;
}

async function writeLockFile(file, lock) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(sortKeys(lock), null, 2)}\n`, "utf8");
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

function owners(lock, exceptId, { includeSeedSpecSkill = true } = {}) {
  const owned = new Map();
  for (const [id, entry] of Object.entries(lock.packages)) {
    if (id === exceptId) continue;
    for (const directory of harnessDirectories(entry.harnesses ?? [])) {
      for (const name of Object.keys(entry.skills ?? {})) owned.set(`${directory}/${name}`, id);
    }
  }
  if (includeSeedSpecSkill && lock.seedspec_skill) {
    for (const directory of harnessDirectories(lock.seedspec_skill.harnesses ?? [])) {
      owned.set(`${directory}/${SEEDSPEC_SKILL_NAME}`, SEEDSPEC_SKILL_OWNER);
    }
  }
  return owned;
}

function sourceFor(directory, input) {
  const relative = path.relative(directory, path.resolve(input)).split(path.sep).join("/");
  return relative === "" ? "." : relative;
}

function selectedHarnesses(harnesses, previous) {
  const selected = harnesses.length > 0
    ? harnesses
    : (previous?.harnesses?.length ? previous.harnesses : [...DEFAULT_INSTALL_HARNESSES]);
  return [...new Set([...(previous?.harnesses ?? []), ...selected])].sort();
}

async function installedDigest(target) {
  if (!(await pathExists(target))) return null;
  try {
    return computeFileSetDigest(await collectFolderFiles(target));
  } catch {
    return null;
  }
}

// 0.6.3 and earlier also wrote generated skills for behavior, reference,
// design, and intent modules. They stay recorded until skill remove.
function isGenerated(skill) {
  return skill.type !== "skill" || skill.kind === "generated";
}

function recordedRef(skill) {
  return skill.ref ?? (skill.package ? `${skill.package}/${skill.module}` : skill.module);
}

function generatedNote(id, name, skill) {
  return `${name} [${skill.type}] is a generated skill that this CLI no longer produces; `
    + `seedspec skill remove ${id} ${name} removes it`;
}

async function changeFor(projectDirectory, directories, previous, skill) {
  if (!previous) return "added";
  if (previous.digest !== skill.digest) return "updated";
  for (const base of directories) {
    if (await installedDigest(path.join(projectDirectory, base, skill.name)) !== skill.digest) return "restored";
  }
  return "unchanged";
}

// Installs the named skill modules (or every allowed one with all) and
// refreshes the skills this package already has in the lock. It never
// removes a skill; skill remove does.
export async function installSkills(input, {
  directory = process.cwd(),
  harnesses = [],
  modules = [],
  all = false,
  refresh = false,
  force = false,
  dryRun = false
} = {}) {
  if (typeof input !== "string" || input === "-") {
    throw installError("seedspec skill install requires a package directory or SPEC.md path, not stdin", "INVALID_ARGUMENTS");
  }
  if (!all && !refresh && modules.length === 0) {
    throw installError("Name the skill modules to install, or pass --all-skills", "SKILLS_REQUIRED");
  }
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  const record = await validatePackage(input);
  const { optionalPackages } = await projectState(projectDirectory);
  const previous = lock.packages[record.manifest.id];
  const previousSkills = previous?.skills ?? {};
  const requested = all ? null : modules;
  const requestedPlan = requested !== null && requested.length === 0
    ? { package: { id: record.manifest.id, name: record.manifest.name, version: record.manifest.version, digest: record.digest }, skills: [], skipped: [] }
    : await planSkills(record, { refs: requested, optionalPackages });
  const entries = collectModules(record, { optionalPackages });
  const kept = [];
  const stale = [];
  for (const [name, skill] of Object.entries(previousSkills)) {
    if (isGenerated(skill) || requestedPlan.skills.some((planned) => planned.name === name)) continue;
    const entry = findModule(entries, recordedRef(skill));
    if (entry && entry.module.type === "skill" && !refusal(entry, ownerOverrides(record))) kept.push(recordedRef(skill));
    else stale.push(name);
  }
  const keptPlan = kept.length > 0 ? await planSkills(record, { refs: kept, optionalPackages }) : { skills: [] };
  const skills = [...requestedPlan.skills];
  for (const skill of keptPlan.skills) {
    const clash = skills.find((candidate) => candidate.name === skill.name);
    if (clash && clash.ref !== skill.ref) {
      throw installError(`Context modules ${clash.ref} and ${skill.ref} both install the skill ${skill.name}`, "SKILL_NAME_COLLISION");
    }
    if (!clash) skills.push(skill);
  }
  const harnessList = selectedHarnesses(harnesses, previous);
  const directories = harnessDirectories(harnessList);

  const taken = owners(lock, record.manifest.id);
  const conflicts = [];
  for (const base of directories) {
    for (const skill of skills) {
      const key = `${base}/${skill.name}`;
      if (taken.has(key)) conflicts.push(`${key} belongs to ${taken.get(key)}`);
      else if (!force && !previousSkills[skill.name] && await pathExists(path.join(projectDirectory, base, skill.name))) {
        conflicts.push(`${key} already exists and is not recorded in ${INSTALL_LOCK_FILE} (use --force to replace it)`);
      }
    }
  }
  if (conflicts.length > 0) throw installError("Install would overwrite skills it does not own", "SKILL_EXISTS", conflicts);

  const changes = [];
  for (const skill of skills) {
    changes.push({ name: skill.name, change: await changeFor(projectDirectory, directories, previousSkills[skill.name], skill) });
  }
  const warnings = [
    ...stale.map((name) => `${name} is recorded, but ${recordedRef(previousSkills[name])} is no longer an installable skill module; `
      + `seedspec skill remove ${record.manifest.id} ${name} removes it`),
    ...Object.entries(previousSkills).filter(([, skill]) => isGenerated(skill))
      .map(([name, skill]) => generatedNote(record.manifest.id, name, skill))
  ];
  const result = {
    package: { ...requestedPlan.package, source: sourceFor(projectDirectory, input) },
    directory: projectDirectory,
    harnesses: harnessList,
    directories,
    lock: path.join(projectDirectory, INSTALL_LOCK_FILE),
    dry_run: dryRun,
    skills: skills.map(({ name, ref, module, kind, digest, notes, package: vendor }) => ({
      name,
      ref,
      module,
      type: "skill",
      kind,
      digest,
      notes,
      ...(vendor ? { package: vendor } : {})
    })),
    skipped: requestedPlan.skipped,
    warnings,
    changes
  };
  if (dryRun) return result;

  for (const base of directories) {
    for (const skill of skills) await writeSkill(path.join(projectDirectory, base, skill.name), skill.files);
  }
  const recorded = { ...previousSkills };
  for (const skill of skills) {
    recorded[skill.name] = {
      ref: skill.ref,
      module: skill.module,
      type: "skill",
      kind: "copied",
      digest: skill.digest,
      ...(skill.package ? { package: skill.package } : {})
    };
  }
  lock.packages[record.manifest.id] = {
    version: record.manifest.version,
    digest: record.digest,
    source: result.package.source,
    harnesses: harnessList,
    skills: recorded
  };
  await writeLockFile(result.lock, lock);
  return result;
}

function findLockedPackage(lock, projectDirectory, target) {
  if (Object.hasOwn(lock.packages, target)) return target;
  const resolved = path.resolve(target);
  return Object.entries(lock.packages)
    .find(([, entry]) => path.resolve(projectDirectory, entry.source) === resolved)?.[0] ?? null;
}

export async function removeSkills(target, { directory = process.cwd(), skills = [], all = false, dryRun = false } = {}) {
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  const id = findLockedPackage(lock, projectDirectory, target);
  if (!id) throw installError(`${target} is not a package recorded in ${INSTALL_LOCK_FILE}`, "NOT_INSTALLED");
  const entry = lock.packages[id];
  const recorded = entry.skills ?? {};
  if (!all && skills.length === 0) throw installError("Name the skills to remove, or pass --all", "SKILLS_REQUIRED");
  const names = [];
  const unknown = [];
  for (const wanted of all ? Object.keys(recorded) : skills) {
    const name = Object.hasOwn(recorded, wanted)
      ? wanted
      : Object.keys(recorded).find((candidate) => recordedRef(recorded[candidate]) === wanted);
    if (name) {
      if (!names.includes(name)) names.push(name);
    } else unknown.push(`${wanted} is not installed from ${id}`);
  }
  if (unknown.length > 0) throw installError("Nothing to remove under that name", "NOT_INSTALLED", unknown);
  const directories = harnessDirectories(entry.harnesses ?? []);
  const result = {
    package: { id, version: entry.version, source: entry.source },
    directory: projectDirectory,
    directories,
    lock: path.join(projectDirectory, INSTALL_LOCK_FILE),
    dry_run: dryRun,
    removed: names.map((name) => ({ name, ref: recordedRef(recorded[name]), type: recorded[name].type }))
  };
  if (dryRun) return result;
  for (const base of directories) {
    for (const name of names) await rm(path.join(projectDirectory, base, name), { recursive: true, force: true });
  }
  for (const name of names) delete recorded[name];
  if (Object.keys(recorded).length === 0) delete lock.packages[id];
  else entry.skills = recorded;
  await writeLockFile(result.lock, lock);
  return result;
}

function seedspecSkillFiles(files) {
  if (!Array.isArray(files) || !files.some((file) => file.relativePath === "SKILL.md")) {
    throw installError("The seedspec skill files are missing SKILL.md", "INVALID_SKILL");
  }
  return [...files]
    .map(({ relativePath, content, mode }) => ({ relativePath, content: Buffer.from(content), mode: mode ?? 0o644 }))
    .sort((left, right) => lexicalCompare(left.relativePath, right.relativePath));
}

export async function installSeedSpecSkill({
  directory = process.cwd(),
  harnesses = [],
  files,
  version = null,
  force = false,
  dryRun = false
} = {}) {
  const skillFiles = seedspecSkillFiles(files);
  const { frontmatter } = splitFrontmatter(
    skillFiles.find((file) => file.relativePath === "SKILL.md").content.toString("utf8"),
    "The seedspec skill"
  );
  assertSkillFrontmatter(frontmatter ?? {}, "The seedspec skill");
  if (frontmatter.name !== SEEDSPEC_SKILL_NAME) {
    throw installError(`The seedspec skill must be named ${SEEDSPEC_SKILL_NAME}`, "INVALID_SKILL");
  }
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  const previous = lock.seedspec_skill;
  const harnessList = selectedHarnesses(harnesses, previous);
  const directories = harnessDirectories(harnessList);
  const digest = computeFileSetDigest(skillFiles);
  const change = await changeFor(projectDirectory, directories, previous, { name: SEEDSPEC_SKILL_NAME, digest });
  const taken = owners(lock, null, { includeSeedSpecSkill: false });
  const conflicts = [];
  for (const base of directories) {
    const key = `${base}/${SEEDSPEC_SKILL_NAME}`;
    if (taken.has(key)) conflicts.push(`${key} belongs to ${taken.get(key)}`);
    else if (!force && !previous && await pathExists(path.join(projectDirectory, base, SEEDSPEC_SKILL_NAME))) {
      conflicts.push(`${key} already exists and is not recorded in ${INSTALL_LOCK_FILE} (use --force to replace it)`);
    }
  }
  if (conflicts.length > 0) throw installError("Install would overwrite skills it does not own", "SKILL_EXISTS", conflicts);
  const result = {
    skill: { name: SEEDSPEC_SKILL_NAME, digest, version, files: skillFiles.map((file) => file.relativePath) },
    directory: projectDirectory,
    harnesses: harnessList,
    directories,
    lock: path.join(projectDirectory, INSTALL_LOCK_FILE),
    dry_run: dryRun,
    change
  };
  if (dryRun) return result;
  for (const base of directories) await writeSkill(path.join(projectDirectory, base, SEEDSPEC_SKILL_NAME), skillFiles);
  lock.seedspec_skill = { version, digest, harnesses: harnessList };
  await writeLockFile(result.lock, lock);
  return result;
}

export async function removeSeedSpecSkill({ directory = process.cwd(), dryRun = false } = {}) {
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  if (!lock.seedspec_skill) throw installError(`The seedspec skill is not recorded in ${INSTALL_LOCK_FILE}`, "NOT_INSTALLED");
  const directories = harnessDirectories(lock.seedspec_skill.harnesses ?? []);
  const result = { directory: projectDirectory, directories, lock: path.join(projectDirectory, INSTALL_LOCK_FILE), dry_run: dryRun };
  if (dryRun) return result;
  for (const base of directories) await rm(path.join(projectDirectory, base, SEEDSPEC_SKILL_NAME), { recursive: true, force: true });
  delete lock.seedspec_skill;
  await writeLockFile(result.lock, lock);
  return result;
}

async function diskProblems(projectDirectory, harnesses, name, digest) {
  const problems = [];
  for (const base of harnessDirectories(harnesses ?? [])) {
    const target = path.join(projectDirectory, base, name);
    if (!(await pathExists(target))) {
      problems.push(`${base}/${name} is missing`);
      continue;
    }
    const installed = await installedDigest(target);
    if (installed === null) problems.push(`${base}/${name} cannot be read as a skill folder (symbolic link or unreadable file)`);
    else if (installed !== digest) problems.push(`${base}/${name} was modified: locked ${digest}; now ${installed}`);
  }
  return problems;
}

export async function verifySkills({ directory = process.cwd(), seedspecSkill = null } = {}) {
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  const { optionalPackages } = await projectState(projectDirectory);
  const packages = [];
  for (const [id, entry] of Object.entries(lock.packages)) {
    const problems = [];
    const warnings = [];
    const skills = entry.skills ?? {};
    const copied = Object.entries(skills).filter(([, skill]) => !isGenerated(skill));
    for (const [name, skill] of Object.entries(skills)) {
      if (isGenerated(skill)) warnings.push(generatedNote(id, name, skill));
    }
    try {
      const record = await validatePackage(path.resolve(projectDirectory, entry.source));
      if (record.manifest.id !== id) problems.push(`package at ${entry.source} is now ${record.manifest.id}`);
      else if (record.digest !== entry.digest) {
        problems.push(`package changed: locked ${entry.digest}; now ${record.digest} (run seedspec skill sync)`);
      } else {
        const entries = collectModules(record, { optionalPackages });
        const overrides = ownerOverrides(record);
        for (const [name, skill] of copied) {
          const found = findModule(entries, recordedRef(skill));
          const reason = found ? refusal(found, overrides) : `${recordedRef(skill)} is no longer in the package`;
          if (reason) {
            problems.push(`${name} is no longer produced: ${reason}; seedspec skill remove ${id} ${name} removes it`);
            continue;
          }
          const [built] = (await planSkills(record, { refs: [recordedRef(skill)], optionalPackages })).skills;
          if (built.name !== name || built.digest !== skill.digest) {
            problems.push(`${name} no longer matches its skill module (run seedspec skill sync)`);
          }
        }
      }
    } catch (error) {
      problems.push(`package at ${entry.source} no longer validates: ${error.message}`);
    }
    for (const [name, skill] of copied) {
      problems.push(...await diskProblems(projectDirectory, entry.harnesses, name, skill.digest));
    }
    packages.push({
      id,
      version: entry.version,
      source: entry.source,
      status: problems.length ? "fail" : "pass",
      problems,
      warnings
    });
  }
  let skill = null;
  if (lock.seedspec_skill) {
    const locked = lock.seedspec_skill;
    const problems = await diskProblems(projectDirectory, locked.harnesses, SEEDSPEC_SKILL_NAME, locked.digest);
    if (seedspecSkill?.files) {
      const shipped = computeFileSetDigest(seedspecSkillFiles(seedspecSkill.files));
      if (shipped !== locked.digest) problems.push(`this CLI ships a different seedspec skill (${shipped}); run seedspec skill sync`);
    }
    skill = { version: locked.version ?? null, status: problems.length ? "fail" : "pass", problems };
  }
  return {
    status: packages.every((entry) => entry.status === "pass") && (skill?.status ?? "pass") === "pass" ? "pass" : "fail",
    lock: path.join(projectDirectory, INSTALL_LOCK_FILE),
    packages,
    seedspec_skill: skill
  };
}

export async function syncSkills({ directory = process.cwd(), dryRun = false, seedspecSkill = null } = {}) {
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  const results = [];
  for (const entry of Object.values(lock.packages)) {
    results.push(await installSkills(path.resolve(projectDirectory, entry.source), {
      directory: projectDirectory,
      harnesses: entry.harnesses,
      refresh: true,
      dryRun
    }));
  }
  let skill = null;
  if (lock.seedspec_skill && seedspecSkill?.files) {
    skill = await installSeedSpecSkill({
      directory: projectDirectory,
      harnesses: lock.seedspec_skill.harnesses,
      files: seedspecSkill.files,
      version: seedspecSkill.version ?? null,
      dryRun
    });
  }
  return { lock: path.join(projectDirectory, INSTALL_LOCK_FILE), dry_run: dryRun, packages: results, seedspec_skill: skill };
}

export async function listInstalledSkills({ directory = process.cwd() } = {}) {
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  return {
    lock: path.join(projectDirectory, INSTALL_LOCK_FILE),
    packages: Object.entries(lock.packages).map(([id, entry]) => ({
      id,
      version: entry.version,
      source: entry.source,
      harnesses: entry.harnesses ?? [],
      skills: Object.entries(entry.skills ?? {}).map(([name, skill]) => ({
        name,
        ref: recordedRef(skill),
        type: skill.type,
        generated: isGenerated(skill)
      }))
    })),
    seedspec_skill: lock.seedspec_skill ?? null
  };
}

export async function listPackageSkills(input, { directory = process.cwd() } = {}) {
  const projectDirectory = path.resolve(directory);
  const record = await validatePackage(input);
  const { optionalPackages } = await projectState(projectDirectory);
  const { available, refused } = await packageSkills(record, { optionalPackages });
  const installed = (await readInstallLock(projectDirectory)).packages[record.manifest.id]?.skills ?? {};
  const installedRefs = new Set(Object.values(installed).map(recordedRef));
  return {
    package: { id: record.manifest.id, version: record.manifest.version, digest: record.digest },
    source: sourceFor(projectDirectory, input),
    skills: available.map((skill) => ({ ...skill, installed: installedRefs.has(skill.ref) })),
    refused
  };
}

export function formatSkillInstall(result) {
  const lines = [
    `${result.dry_run ? "Would install" : "Installed"} skills from ${result.package.id}@${result.package.version} (${result.package.digest})`,
    `Harnesses: ${result.harnesses.join(", ")} -> ${result.directories.join(", ")}`
  ];
  for (const skill of result.skills) {
    const change = result.changes.find((entry) => entry.name === skill.name)?.change;
    lines.push(`  ${skill.name}${skill.ref !== skill.name ? ` [${skill.ref}]` : ""} ${change}`);
    for (const note of skill.notes) lines.push(`    note: ${note}`);
  }
  for (const entry of result.skipped ?? []) lines.push(`  not installed: ${entry.ref}: ${entry.reason}`);
  for (const warning of result.warnings ?? []) lines.push(`  warning: ${warning}`);
  if (!result.dry_run) lines.push(`Lock: ${result.lock}`);
  return lines.join("\n");
}

export function formatSkillRemoval(result) {
  const lines = [`${result.dry_run ? "Would remove" : "Removed"} from ${result.package.id}@${result.package.version}:`];
  for (const skill of result.removed) {
    lines.push(`  ${skill.name}${skill.ref !== skill.name ? ` [${skill.ref}]` : ""}${skill.type !== "skill" ? ` (generated ${skill.type})` : ""}`);
  }
  lines.push(`Directories: ${result.directories.join(", ")}`);
  return lines.join("\n");
}

export function formatSeedSpecSkillInstall(result) {
  const version = result.skill.version ? `CLI ${result.skill.version}, ` : "";
  const lines = [
    `${result.dry_run ? "Would install" : "Installed"} the seedspec skill (${version}${result.skill.digest})`,
    `Harnesses: ${result.harnesses.join(", ")} -> ${result.directories.join(", ")}`,
    `  ${SEEDSPEC_SKILL_NAME} ${result.change}`
  ];
  if (!result.dry_run) lines.push(`Lock: ${result.lock}`);
  return lines.join("\n");
}

export function formatInstalledSkills(listing) {
  if (listing.packages.length === 0 && !listing.seedspec_skill) return `No skills recorded in ${listing.lock}`;
  const lines = [];
  if (listing.seedspec_skill) {
    lines.push(`seedspec skill (CLI ${listing.seedspec_skill.version ?? "unknown"}) -> ${harnessDirectories(listing.seedspec_skill.harnesses ?? []).join(", ")}`);
  }
  for (const entry of listing.packages) {
    lines.push(`${entry.id}@${entry.version} (${entry.source}) -> ${harnessDirectories(entry.harnesses).join(", ")}`);
    for (const skill of entry.skills) {
      lines.push(`  ${skill.name}${skill.ref !== skill.name ? ` [${skill.ref}]` : ""}`
        + `${skill.generated ? ` (generated ${skill.type} skill from an earlier CLI)` : ""}`);
    }
  }
  return lines.join("\n");
}

export function formatPackageSkills(listing) {
  const lines = [`${listing.package.id}@${listing.package.version}: ${listing.skills.length} skill module${listing.skills.length === 1 ? "" : "s"}`];
  for (const skill of listing.skills) {
    lines.push(`  ${skill.ref}${skill.installed ? " (installed)" : ""}`, `    ${skill.description}`);
  }
  for (const skill of listing.refused) lines.push(`  ${skill.ref} (not installable: ${skill.reason})`);
  if (listing.skills.length > 0) {
    lines.push(`Install one with: seedspec skill install ${listing.source} ${listing.skills[0].ref}`);
  }
  return lines.join("\n");
}

export function formatSkillVerification(report) {
  if (report.packages.length === 0 && !report.seedspec_skill) return `No skills recorded in ${report.lock}`;
  const lines = [];
  for (const entry of report.packages) {
    lines.push(`${entry.status.toUpperCase()} ${entry.id}@${entry.version} (${entry.source})`);
    for (const problem of entry.problems) lines.push(`  - ${problem}`);
    for (const warning of entry.warnings) lines.push(`  warning: ${warning}`);
  }
  if (report.seedspec_skill) {
    const skill = report.seedspec_skill;
    lines.push(`${skill.status.toUpperCase()} seedspec skill${skill.version ? ` (CLI ${skill.version})` : ""}`);
    for (const problem of skill.problems) lines.push(`  - ${problem}`);
  }
  lines.push(`Skill verification: ${report.status}`);
  return lines.join("\n");
}
