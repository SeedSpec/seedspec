import { chmod, lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { SeedSpecError } from "./errors.js";
import { pathExists } from "./files.js";
import { computeFileSetDigest, lexicalCompare } from "./integrity.js";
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

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const SKILL_NAME_MAX = 64;
const SKILL_DESCRIPTION_MAX = 1024;
const SKILL_COMPATIBILITY_MAX = 500;
const BUILDER_STAGES = new Set(["implementation", "verification"]);
const BEFORE_YOU_DELIVER = "Produce the deliverable, then look at the result itself (render it, open it, run it) "
  + "and check each item above against what you see. Do not report a check you did not do.";
const STRENGTH_LINES = {
  must: "**Strength:** must. The project owner requires this.",
  should: "**Strength:** should. The project owner recommends this; if the result does not meet it, say so.",
  may: "**Strength:** may. Optional guidance."
};
const NOT_INSTALLED = {
  intent: "a bundled package's intent is not installed; the owner's decisions take precedence",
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
    without: (names) => {
      const excluded = new Set(names.map((name) => name.toLowerCase()));
      const kept = sections.filter((section) => !excluded.has(section.name.toLowerCase()))
        .map((section) => [`## ${section.name}`, ...section.lines].join("\n"));
      return [preamble.join("\n").replace(/^#\s+.+$/mu, ""), ...kept].join("\n").trim();
    },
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

function provenance(context, module, type) {
  return {
    "seedspec-package": `${context.record.manifest.id}@${context.record.manifest.version}`,
    "seedspec-module": module.id,
    "seedspec-type": type
  };
}

function vendorLine(context) {
  if (!context.owner) return null;
  const { record, owner, decisions } = context;
  const precedence = decisions
    ? `The owner's decisions in the \`${decisions}\` skill, request, SPEC.md, and modules take precedence over it.`
    : "The owner's request, SPEC.md, and modules take precedence over it.";
  return `> From ${record.manifest.name} (${record.manifest.id}@${record.manifest.version}), a package bundled in `
    + `${owner.manifest.name}. ${precedence}`;
}

function demoteHeadings(markdown) {
  let fence = null;
  return markdown.split("\n").map((line) => {
    const marker = /^\s*(```|~~~)/u.exec(line);
    if (marker) fence = fence === null ? marker[1] : (fence === marker[1] ? null : fence);
    return fence === null && /^#{1,5}\s/u.test(line) ? `#${line}` : line;
  }).join("\n");
}

function overridesFrom(frontmatter, label) {
  const overrides = frontmatter?.overrides ?? [];
  if (!Array.isArray(overrides) || overrides.some((entry) => typeof entry?.module !== "string")) {
    throw installError(`${label} overrides must list { module, reason } entries`, "INVALID_MODULE_FRONTMATTER");
  }
  return overrides.map((entry) => ({ module: entry.module, reason: String(entry.reason ?? "").trim() }));
}

async function buildDecisionsSkill(context, modules) {
  const { record } = context;
  const loaded = [];
  for (const module of modules) {
    const label = moduleLabel(module);
    const { frontmatter, body } = splitFrontmatter((await loadModule(record, module)).text, label);
    const sections = markdownSections(body);
    loaded.push({
      module,
      title: sections.title ?? frontmatter?.name ?? module.id,
      body: (sections.title ? body.replace(/^#\s+.+$/mu, "") : body).trim(),
      overrides: overridesFrom(frontmatter, label)
    });
  }
  const name = skillNameFor(`${record.manifest.id}-decisions`, `Package ${record.manifest.id}`);
  const lines = [
    `# ${record.manifest.name}: owner decisions`,
    "",
    `> From the ${record.manifest.name} SeedSpec (${record.manifest.id}@${record.manifest.version}). `
      + "These are the owner's decisions. They take precedence over every skill installed from a bundled package.",
    ""
  ];
  for (const entry of loaded) {
    if (loaded.length > 1) lines.push(`## ${entry.title}`, "", demoteHeadings(entry.body), "");
    else lines.push(entry.body, "");
  }
  const overrides = loaded.flatMap((entry) => entry.overrides);
  if (overrides.length > 0) {
    lines.push("## Vendor rules the owner overrides", "");
    for (const override of overrides) lines.push(`- \`${override.module}\`${override.reason ? `: ${override.reason}` : ""}`);
    lines.push("");
  }
  const description = `The owner's decisions for ${record.manifest.name}. Read before using any other skill in this project; `
    + "they take precedence over skills from bundled packages.";
  const skillFrontmatter = {
    name,
    description,
    metadata: {
      "seedspec-package": `${record.manifest.id}@${record.manifest.version}`,
      "seedspec-module": modules.map((module) => module.id).join(","),
      "seedspec-type": "intent"
    }
  };
  assertSkillFrontmatter(skillFrontmatter, `Package ${record.manifest.id} decisions`);
  return {
    skill: {
      name,
      module: modules.map((module) => module.id).join(","),
      type: "intent",
      kind: "generated",
      notes: [],
      files: [skillFile(skillFrontmatter, lines.join("\n"))]
    },
    overrides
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

function validSkillName(value) {
  return typeof value === "string" && skillNameProblems(value).length === 0;
}

function skillFile(frontmatter, body) {
  return { relativePath: "SKILL.md", content: Buffer.from(skillMarkdown(frontmatter, body), "utf8"), mode: 0o644 };
}

function descriptionFor(value, notes) {
  const description = String(value).trim();
  if (description.length <= SKILL_DESCRIPTION_MAX) return description;
  notes.push(`description shortened to ${SKILL_DESCRIPTION_MAX} characters`);
  return description.slice(0, SKILL_DESCRIPTION_MAX);
}

async function buildSkillModule(context, module) {
  const label = moduleLabel(module);
  const loaded = await loadModule(context.record, module);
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
  normalized.name = context.name(base);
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
  return {
    name: normalized.name,
    module: module.id,
    type: "skill",
    kind: "copied",
    notes,
    files: [
      unchanged
        ? { relativePath: "SKILL.md", content: Buffer.from(loaded.text, "utf8"), mode: 0o644 }
        : skillFile(normalized, body),
      ...loaded.companions
    ]
  };
}

function behaviorRules(sections) {
  const outcome = sections.get("Outcome");
  const recovery = sections.get("Recovery");
  if (outcome && recovery) return { outcome, recovery, structured: true };
  return { outcome: sections.without(["Judge"]), recovery: "", structured: false };
}

async function buildBehaviorSkill(context, module) {
  const label = moduleLabel(module);
  const loaded = await loadModule(context.record, module);
  const { frontmatter, body } = splitFrontmatter(loaded.text, label);
  const metadata = frontmatter ?? {};
  const notes = [];
  const name = context.name(validSkillName(metadata.name) ? metadata.name : skillNameFor(module.id, label));
  const description = descriptionFor(metadata.description ?? module.description, notes);
  const sections = markdownSections(body);
  const { outcome, recovery, structured } = behaviorRules(sections);
  const strength = Object.hasOwn(STRENGTH_LINES, metadata.strength) ? metadata.strength : "must";
  const lines = [`# ${sections.title ?? metadata.name ?? module.id}`, ""];
  const vendor = vendorLine(context);
  if (vendor) lines.push(vendor, "");
  if (metadata["applies-when"]) {
    lines.push(`**Applies when:** ${String(metadata["applies-when"]).trim()} Otherwise this skill does not apply.`, "");
  }
  lines.push(STRENGTH_LINES[strength], "");
  lines.push("## What must be true", "", outcome, "");
  lines.push("## Before you deliver", "", BEFORE_YOU_DELIVER, "");
  if (recovery) lines.push("## If something is wrong", "", recovery, "");
  const knownFailures = structured ? sections.get("Known failures") : "";
  if (knownFailures) lines.push("## Common mistakes", "", knownFailures, "");
  if (!structured) notes.push("no ## Outcome and ## Recovery sections; the body without ## Judge is used as the rules");
  const skillFrontmatter = { name, description, metadata: provenance(context, module, "behavior") };
  assertSkillFrontmatter(skillFrontmatter, label);
  return {
    name,
    module: module.id,
    type: "behavior",
    kind: "generated",
    strength,
    notes,
    warnings: strength === "must"
      ? [`${name} is a must behavior: the bridge cannot judge it, so nothing checks it after delivery`]
      : [],
    files: [skillFile(skillFrontmatter, lines.join("\n"))]
  };
}

function companionsWithoutSkill(companions, label) {
  if (companions.some((file) => file.relativePath === "SKILL.md")) {
    throw installError(`${label} has a SKILL.md beside its entrypoint; declare it as a skill module instead`, "SKILL_NAME_COLLISION");
  }
  return companions;
}

async function buildReferenceSkill(context, module) {
  const label = moduleLabel(module);
  const { record } = context;
  const loaded = await loadModule(record, module);
  const { frontmatter, body } = splitFrontmatter(loaded.text, label);
  const metadata = frontmatter ?? {};
  const notes = [];
  const name = context.name(skillNameFor(module.id, label));
  const description = descriptionFor(metadata.description ?? module.description, notes);
  const header = vendorLine(context)
    ?? `> Reference from the ${record.manifest.name} SeedSpec (${record.manifest.id}@${record.manifest.version}). `
      + "Use it for facts and examples. When it conflicts with the current request or SPEC.md, follow those.";
  const skillFrontmatter = { name, description, metadata: provenance(context, module, "reference") };
  assertSkillFrontmatter(skillFrontmatter, label);
  return {
    name,
    module: module.id,
    type: "reference",
    kind: "generated",
    notes,
    files: [
      skillFile(skillFrontmatter, `${header}\n\n${body.trim()}`),
      ...companionsWithoutSkill(loaded.companions, label)
    ]
  };
}

async function buildDesignSkill(context, module) {
  const label = moduleLabel(module);
  const { record } = context;
  const loaded = await loadModule(record, module);
  const { frontmatter, body } = splitFrontmatter(loaded.text, label);
  const metadata = frontmatter ?? {};
  const notes = [];
  const name = context.name(skillNameFor(`design-${metadata.name ?? module.id}`, label));
  const sections = markdownSections(body);
  const content = body.trim();
  const tokenFiles = loaded.companions.some((file) => file.relativePath.endsWith(".tokens.json"));
  const lines = [
    `# ${sections.title ?? metadata.name ?? module.id} design values`,
    "",
    vendorLine(context)
      ?? `> Design values from the ${record.manifest.name} SeedSpec (${record.manifest.id}@${record.manifest.version}).`,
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
  const description = descriptionFor(
    `${String(metadata.description ?? module.description).trim()} Use before writing or changing styles, themes, or UI.`,
    notes
  );
  const skillFrontmatter = { name, description, metadata: provenance(context, module, "design") };
  assertSkillFrontmatter(skillFrontmatter, label);
  return {
    name,
    module: module.id,
    type: "design",
    kind: "generated",
    notes,
    files: [
      skillFile(skillFrontmatter, lines.join("\n")),
      ...companionsWithoutSkill(loaded.companions, label)
    ]
  };
}

const BUILDERS = {
  skill: buildSkillModule,
  behavior: buildBehaviorSkill,
  reference: buildReferenceSkill,
  design: buildDesignSkill
};

function packageContext(record, owner, prefix, decisions = null) {
  return {
    record,
    owner,
    decisions,
    name: (base) => (prefix ? skillNameFor(`${prefix}-${base}`, `Bundled package ${record.manifest.id}`) : base)
  };
}

function excludedReason(module, build) {
  const stages = module.applies_to?.stages;
  if (stages && !stages.some((stage) => BUILDER_STAGES.has(stage))) return `applies only to ${stages.join(", ")}`;
  if (!build) return NOT_INSTALLED[module.type] ?? `no skill mapping for type ${module.type}`;
  return null;
}

export async function planInstall(record, { optionalPackages = [] } = {}) {
  const skills = [];
  const skipped = [];
  const bundled = [];
  const warnings = [];
  const overridden = new Map();
  const add = (built, vendorId) => {
    const clash = skills.find((skill) => skill.name === built.name);
    if (clash) {
      throw installError(
        `Context modules ${clash.module} and ${built.module} both install the skill ${built.name}`,
        "SKILL_NAME_COLLISION"
      );
    }
    if (vendorId) built.package = vendorId;
    built.digest = computeFileSetDigest(built.files);
    skills.push(built);
  };
  const visit = async (context) => {
    const vendorId = context.owner ? context.record.manifest.id : undefined;
    const ownerIntents = [];
    for (const module of context.record.manifest.context_modules ?? []) {
      const override = vendorId ? overridden.get(`${vendorId}/${module.id}`) : undefined;
      if (override) {
        override.used = true;
        skipped.push({
          module: module.id,
          type: module.type,
          package: vendorId,
          overridden: true,
          reason: `overridden by the owner${override.reason ? `: ${override.reason}` : ""}`
        });
        continue;
      }
      if (!vendorId && module.type === "intent" && !excludedReason(module, buildDecisionsSkill)) {
        ownerIntents.push(module);
        continue;
      }
      const build = BUILDERS[module.type];
      const reason = excludedReason(module, build);
      if (reason) {
        skipped.push({ module: module.id, type: module.type, reason, ...(vendorId ? { package: vendorId } : {}) });
        continue;
      }
      add(await build(context, module), vendorId);
    }
    let decisions = context.decisions;
    if (ownerIntents.length > 0) {
      const built = await buildDecisionsSkill(context, ownerIntents);
      add(built.skill);
      decisions = built.skill.name;
      for (const override of built.overrides) overridden.set(override.module, { ...override, used: false });
    }
    for (const { declaration, record: child } of context.record.bundledPackages ?? []) {
      if (declaration.optional && !optionalPackages.includes(declaration.id)) {
        skipped.push({
          package: declaration.id,
          type: "bundled-package",
          reason: `optional bundled package not enabled in ${DEFAULT_PROJECT_FILE}`
        });
        continue;
      }
      bundled.push({ id: child.manifest.id, version: child.manifest.version, digest: child.digest });
      await visit(packageContext(child, record, slug(child.manifest.id), decisions));
    }
  };
  await visit(packageContext(record, null, null));
  for (const [module, override] of overridden) {
    if (!override.used) warnings.push(`the owner overrides ${module}, but no installed bundled package has that module`);
  }
  return {
    package: {
      id: record.manifest.id,
      name: record.manifest.name,
      version: record.manifest.version,
      digest: record.digest
    },
    bundled,
    skills,
    skipped,
    warnings: [...skills.flatMap((skill) => skill.warnings ?? []), ...warnings]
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

async function enabledOptionalPackages(projectDirectory) {
  const file = path.join(projectDirectory, DEFAULT_PROJECT_FILE);
  if (!(await pathExists(file))) return [];
  return (await loadProject(file)).optional_packages;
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
  const plan = await planInstall(record, { optionalPackages: await enabledOptionalPackages(projectDirectory) });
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
    bundled: plan.bundled,
    skills: plan.skills.map(({ name, module, type, kind, digest, notes, package: vendor }) => ({
      name,
      module,
      type,
      kind,
      digest,
      notes,
      ...(vendor ? { package: vendor } : {})
    })),
    skipped: plan.skipped,
    warnings: plan.warnings,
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
    bundled: plan.bundled,
    skills: Object.fromEntries(plan.skills.map((skill) => [skill.name, {
      module: skill.module,
      type: skill.type,
      kind: skill.kind,
      digest: skill.digest,
      ...(skill.package ? { package: skill.package } : {})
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
    const vendor = skill.package ? ` from ${skill.package}` : "";
    lines.push(`  ${skill.name} [${skill.type}, ${skill.kind}${vendor}] ${change}`);
    for (const note of skill.notes) lines.push(`    note: ${note}`);
  }
  for (const entry of result.changes.filter((change) => change.change === "removed")) {
    lines.push(`  ${entry.name} removed`);
  }
  for (const entry of result.skipped) {
    const subject = entry.module ? `${entry.module} [${entry.type}${entry.package ? ` from ${entry.package}` : ""}]` : `${entry.package} [${entry.type}]`;
    lines.push(`  not installed: ${subject} ${entry.reason}`);
  }
  for (const warning of result.warnings ?? []) lines.push(`  warning: ${warning}`);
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
