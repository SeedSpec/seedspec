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
  intent: "a bundled package's intent is not installed; the owner's decisions take precedence"
};
export const INSTALL_TYPES = Object.freeze([
  "intent",
  "skill",
  "behavior",
  "evaluation",
  "policy",
  "reference",
  "implementation-profile",
  "design"
]);
export const LEGACY_INSTALL_TYPES = Object.freeze(["behavior", "design", "intent", "reference", "skill"]);
export const INSTALL_TYPE_FLAGS = Object.freeze({
  intent: "intent",
  skill: "skills",
  behavior: "behaviors",
  evaluation: "evaluations",
  policy: "policies",
  reference: "references",
  "implementation-profile": "profiles",
  design: "designs"
});
const TYPE_WORDS = new Map([
  ...INSTALL_TYPES.flatMap((type) => [[type, type], [INSTALL_TYPE_FLAGS[type], type]]),
  ["intents", "intent"],
  ["implementation-profiles", "implementation-profile"],
  ["profile", "implementation-profile"]
]);
export const SEEDSPEC_SKILL_NAME = "seedspec";

export function installTypeFromWord(word) {
  return TYPE_WORDS.get(String(word).toLowerCase()) ?? null;
}

export function normalizeInstallTypes(words) {
  const types = new Set();
  for (const word of words) {
    if (String(word).toLowerCase() === "all") {
      for (const type of INSTALL_TYPES) types.add(type);
      continue;
    }
    const type = installTypeFromWord(word);
    if (!type) {
      throw installError(
        `Unknown module type: ${word} (types: ${INSTALL_TYPES.join(", ")}, or all)`,
        "UNKNOWN_INSTALL_TYPE"
      );
    }
    types.add(type);
  }
  return [...types].sort(lexicalCompare);
}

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

async function readIntents(record, modules) {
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
  return loaded;
}

function buildDecisionsSkill(context, modules, loaded) {
  const { record } = context;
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

function codeSpan(text) {
  const value = String(text);
  const longest = Math.max(0, ...[...value.matchAll(/`+/gu)].map((match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = value.startsWith("`") || value.endsWith("`") ? " " : "";
  return `${fence}${pad}${value}${pad}${fence}`;
}

function packageLine(context, kind) {
  const { record } = context;
  return vendorLine(context)
    ?? `> ${kind} from the ${record.manifest.name} SeedSpec (${record.manifest.id}@${record.manifest.version}).`;
}

function moduleBody(sections, body) {
  const content = (sections.title ? body.replace(/^#\s+.+$/mu, "") : body).trim();
  return content ? demoteHeadings(content) : "";
}

function structuredList(value, label, notes) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((entry) => entry === null || typeof entry !== "object")) {
    notes.push(`${label} in the frontmatter is not a list of entries; only the module text is used`);
    return [];
  }
  return value;
}

const EVALUATION_WORDING = [
  "These checks say how the delivered work will be judged. Use them to understand what done means, "
    + "and build work that would pass them. Do not change the checks, or the files and fixtures they read, "
    + "to make them pass.",
  "",
  "**What this skill cannot do.** An evaluation is meant to be run by someone other than the builder: on a "
    + "read-only copy of the delivery, outside the builder's reach, and only with the operator's authorization, "
    + "because commands from a package are untrusted content. Installed as a skill, the checks sit inside the "
    + "builder's reach and nothing runs them. Do not run them unless the owner or operator asks you to, and do "
    + "not report your own run as a check result. To run them as evidence, the operator uses "
    + "`seedspec check <package> --evaluate <script> --workspace <dir>` with an evaluator they supply, or their "
    + "own runner."
];

async function buildEvaluationSkill(context, module) {
  const label = moduleLabel(module);
  const loaded = await loadModule(context.record, module);
  const { frontmatter, body } = splitFrontmatter(loaded.text, label);
  const metadata = frontmatter ?? {};
  const notes = [];
  const name = context.name(skillNameFor(module.id, label));
  const sections = markdownSections(body);
  const checks = structuredList(metadata.checks, "checks", notes);
  const lines = [
    `# ${sections.title ?? metadata.name ?? module.id} (evaluation)`,
    "",
    packageLine(context, "Evaluation"),
    "",
    ...EVALUATION_WORDING,
    ""
  ];
  const criteria = module.applies_to?.success_criteria;
  if (criteria) lines.push(`**Success criteria:** ${criteria.map(codeSpan).join(", ")}`, "");
  if (checks.length > 0) {
    lines.push("## Checks", "");
    for (const check of checks) {
      const bound = check.criterion ? ` (criterion ${codeSpan(check.criterion)})` : "";
      lines.push(`- ${codeSpan(check.id ?? "check")}${bound}: ${String(check.description ?? "").trim()}`);
      const argv = Array.isArray(check.run?.argv) ? check.run.argv : null;
      if (argv) {
        const timeout = check.run.timeout_seconds ? `, timeout ${check.run.timeout_seconds} s` : "";
        lines.push(`  ${check.kind ?? "command"}${timeout}: ${codeSpan(JSON.stringify(argv))}`);
      }
    }
    lines.push("");
  } else {
    notes.push("no checks in the frontmatter; the module text is the evaluation");
  }
  const text = moduleBody(sections, body);
  if (text) lines.push("## From the module", "", text, "");
  const description = descriptionFor(
    `${String(metadata.description ?? module.description).trim()} Open to see how the delivered work will be judged; `
      + "do not run or change these checks without the operator's authorization.",
    notes
  );
  const skillFrontmatter = { name, description, metadata: provenance(context, module, "evaluation") };
  assertSkillFrontmatter(skillFrontmatter, label);
  return {
    name,
    module: module.id,
    type: "evaluation",
    kind: "generated",
    notes,
    warnings: [`${name} is an evaluation: the bridge cannot run it independently, so its checks are only words to the builder`],
    files: [
      skillFile(skillFrontmatter, lines.join("\n")),
      ...companionsWithoutSkill(loaded.companions, label)
    ]
  };
}

const POLICY_WORDING = [
  "These rules hold for the whole session while you work in this project, whether or not this skill is open. "
    + "Follow every `must` rule. Follow `should` rules unless the owner says otherwise, and say when you did not. "
    + "If a rule blocks the work, stop and say so instead of working around it.",
  "",
  "**What this skill cannot do.** A skill is read on demand, so these rules are not always-on context, and "
    + "nothing here enforces them. Protected files, network limits, and confined writes need operating-system or "
    + "harness controls; command and content patterns are advisory even where a harness applies them. Where a "
    + "rule names enforcement, this skill only states what the package asks a harness to do."
];

function enforcementText(enforce) {
  if (enforce === null || typeof enforce !== "object" || Array.isArray(enforce)) return null;
  const labels = (entries) => (Array.isArray(entries) ? entries.map((entry) => entry?.label ?? entry?.regex).join(", ") : "");
  const parts = [];
  for (const [key, value] of Object.entries(enforce)) {
    if (key === "protect" && Array.isArray(value)) parts.push(`protect ${value.map(codeSpan).join(", ")}`);
    else if (key === "network") parts.push(`network ${value}`);
    else if (key === "confine_writes") parts.push(value ? "writes confined to the workspace" : "writes not confined");
    else if (key === "runtime_trap" && Array.isArray(value)) parts.push(`runtime trap on ${value.join(", ")}`);
    else if (key === "allowed_imports" && Array.isArray(value)) parts.push(`allowed imports ${value.map(codeSpan).join(", ")}`);
    else if (key === "deny_exec") parts.push(`deny commands matching ${labels(value)} (advisory)`);
    else if (key === "deny_content") {
      const paths = Array.isArray(value?.paths) ? ` in ${value.paths.map(codeSpan).join(", ")}` : "";
      parts.push(`deny content matching ${labels(value?.patterns)}${paths} (advisory)`);
    } else parts.push(codeSpan(key));
  }
  return parts.length > 0 ? parts.join("; ") : null;
}

async function buildPolicySkill(context, module) {
  const label = moduleLabel(module);
  const loaded = await loadModule(context.record, module);
  const { frontmatter, body } = splitFrontmatter(loaded.text, label);
  const metadata = frontmatter ?? {};
  const notes = [];
  const name = context.name(skillNameFor(module.id, label));
  const sections = markdownSections(body);
  const rules = structuredList(metadata.rules, "rules", notes);
  const lines = [
    `# ${sections.title ?? metadata.name ?? module.id} (policy)`,
    "",
    packageLine(context, "Policy"),
    "",
    ...POLICY_WORDING,
    ""
  ];
  if (typeof metadata.workspace === "string") lines.push(`**Workspace:** ${codeSpan(metadata.workspace)}`, "");
  if (typeof metadata.on_conflict === "string") lines.push(`**On conflict:** ${metadata.on_conflict.trim()}`, "");
  if (rules.length > 0) {
    lines.push("## Rules", "");
    for (const rule of rules) {
      const strength = Object.hasOwn(STRENGTH_LINES, rule.strength) ? rule.strength : "must";
      const enforcement = enforcementText(rule.enforce);
      lines.push(`- **${strength}** ${codeSpan(rule.id ?? "rule")}: ${String(rule.rule ?? "").trim()}`
        + (enforcement ? ` Enforcement the package asks for, not applied by this skill: ${enforcement}.` : ""));
    }
    lines.push("");
  } else {
    notes.push("no rules in the frontmatter; the module text is the policy");
  }
  const text = moduleBody(sections, body);
  if (text) lines.push("## From the module", "", text, "");
  const description = descriptionFor(
    `${String(metadata.description ?? module.description).trim()} Rules for the whole session: read before starting any work in this project.`,
    notes
  );
  const skillFrontmatter = { name, description, metadata: provenance(context, module, "policy") };
  assertSkillFrontmatter(skillFrontmatter, label);
  return {
    name,
    module: module.id,
    type: "policy",
    kind: "generated",
    notes,
    warnings: [`${name} is a policy: the bridge cannot enforce it or keep it in context, so its rules are only words to the builder`],
    files: [
      skillFile(skillFrontmatter, lines.join("\n")),
      ...companionsWithoutSkill(loaded.companions, label)
    ]
  };
}

const PROFILE_WORDING = [
  "Build with this profile: its stack, structure, and conventions are the route this project chose. It does not "
    + "change what done means. The owner's request, SPEC.md, and its success criteria still decide that, and they "
    + "win where this profile disagrees.",
  "",
  "**What this skill cannot do.** Nothing checks that the work follows this profile. If the project selects a "
    + "different profile, this skill stays until `seedspec install sync` replaces it; `seedspec install verify` "
    + "reports the change."
];

async function buildProfileSkill(context, module) {
  const label = moduleLabel(module);
  const { record } = context;
  const loaded = await loadModule(record, module);
  const { frontmatter, body } = splitFrontmatter(loaded.text, label);
  const metadata = frontmatter ?? {};
  const notes = [];
  const name = context.name(skillNameFor(module.id, label));
  const sections = markdownSections(body);
  const lines = [
    `# ${sections.title ?? metadata.name ?? module.id} (implementation profile)`,
    "",
    `> The implementation profile selected for the ${record.manifest.name} SeedSpec `
      + `(${record.manifest.id}@${record.manifest.version}) in \`.seedspec/project.yaml\`. `
      + "Only the selected profile is installed; the package's other profiles are not.",
    "",
    ...PROFILE_WORDING,
    ""
  ];
  const text = moduleBody(sections, body);
  if (text) lines.push("## From the module", "", text, "");
  const description = descriptionFor(
    `${String(metadata.description ?? module.description).trim()} The implementation profile this project selected; `
      + "use when choosing the stack, structure, or tools.",
    notes
  );
  const skillFrontmatter = { name, description, metadata: provenance(context, module, "implementation-profile") };
  assertSkillFrontmatter(skillFrontmatter, label);
  return {
    name,
    module: module.id,
    type: "implementation-profile",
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
  design: buildDesignSkill,
  evaluation: buildEvaluationSkill,
  policy: buildPolicySkill,
  "implementation-profile": buildProfileSkill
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

function notSelectedReason(type) {
  return `type not selected (install it with --${INSTALL_TYPE_FLAGS[type]})`;
}

function profileReason(module, vendorId, profile) {
  if (vendorId) return "a bundled package's implementation profile is not selected by project state";
  if (profile === module.id) return null;
  return profile
    ? `not the selected implementation profile (${profile} is selected in ${DEFAULT_PROJECT_FILE})`
    : `no implementation profile is selected in ${DEFAULT_PROJECT_FILE}`;
}

export async function planInstall(record, {
  optionalPackages = [],
  types = LEGACY_INSTALL_TYPES,
  profile = null
} = {}) {
  const selected = new Set(normalizeInstallTypes(types));
  const skills = [];
  const skipped = [];
  const bundled = [];
  const warnings = [];
  const overridden = new Map();
  let ownerIntentsSkipped = false;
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
  const skip = (module, reason, vendorId, extra = {}) => {
    skipped.push({ module: module.id, type: module.type, reason, ...(vendorId ? { package: vendorId } : {}), ...extra });
  };
  const visit = async (context) => {
    const vendorId = context.owner ? context.record.manifest.id : undefined;
    const ownerIntents = [];
    for (const module of context.record.manifest.context_modules ?? []) {
      const override = vendorId ? overridden.get(`${vendorId}/${module.id}`) : undefined;
      if (override) {
        override.used = true;
        skip(module, `overridden by the owner${override.reason ? `: ${override.reason}` : ""}`, vendorId, { overridden: true });
        continue;
      }
      if (!vendorId && module.type === "intent" && !excludedReason(module, buildDecisionsSkill)) {
        ownerIntents.push(module);
        continue;
      }
      const build = BUILDERS[module.type];
      const reason = excludedReason(module, build)
        ?? (selected.has(module.type) ? null : notSelectedReason(module.type))
        ?? (module.type === "implementation-profile" ? profileReason(module, vendorId, profile) : null);
      if (reason) {
        skip(module, reason, vendorId, selected.has(module.type) || build === undefined ? {} : { not_selected: true });
        continue;
      }
      add(await build(context, module), vendorId);
    }
    let decisions = context.decisions;
    if (ownerIntents.length > 0) {
      const loaded = await readIntents(context.record, ownerIntents);
      const overrides = loaded.flatMap((entry) => entry.overrides);
      if (selected.has("intent")) {
        const built = buildDecisionsSkill(context, ownerIntents, loaded);
        add(built.skill);
        decisions = built.skill.name;
      } else {
        ownerIntentsSkipped = true;
        for (const module of ownerIntents) skip(module, notSelectedReason("intent"), undefined, { not_selected: true });
      }
      for (const override of overrides) overridden.set(override.module, { ...override, used: false });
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
  if (ownerIntentsSkipped && skills.some((skill) => skill.package)) {
    warnings.push("skills from bundled packages are installed without the owner's decisions; add --intent so they take precedence");
  }
  return {
    package: {
      id: record.manifest.id,
      name: record.manifest.name,
      version: record.manifest.version,
      digest: record.digest
    },
    types: [...selected].sort(lexicalCompare),
    bundled,
    skills,
    skipped,
    warnings: [...skills.flatMap((skill) => skill.warnings ?? []), ...warnings]
  };
}

function countModules(record, optionalPackages, counts = new Map(), isBundled = false) {
  for (const module of record.manifest.context_modules ?? []) {
    const entry = counts.get(module.type) ?? { type: module.type, modules: 0, bundled: 0, skills: 0 };
    entry.modules += 1;
    if (isBundled) entry.bundled += 1;
    counts.set(module.type, entry);
  }
  for (const { declaration, record: child } of record.bundledPackages ?? []) {
    if (declaration.optional && !optionalPackages.includes(declaration.id)) continue;
    countModules(child, optionalPackages, counts, true);
  }
  return counts;
}

export async function summarizeInstallTypes(input, { directory = process.cwd() } = {}) {
  if (typeof input !== "string" || input === "-") {
    throw installError("seedspec install requires a package directory or SPEC.md path, not stdin", "INVALID_ARGUMENTS");
  }
  const projectDirectory = path.resolve(directory);
  const state = await projectState(projectDirectory);
  const record = await validatePackage(input);
  const plan = await planInstall(record, { ...state, types: INSTALL_TYPES });
  const counts = countModules(record, state.optionalPackages);
  for (const skill of plan.skills) {
    const entry = counts.get(skill.type);
    if (entry) entry.skills += 1;
  }
  const lock = await readInstallLock(projectDirectory);
  const previous = lock.packages[record.manifest.id];
  return {
    package: plan.package,
    source: sourceFor(projectDirectory, input),
    recorded_types: previous ? (previous.types ?? [...LEGACY_INSTALL_TYPES]) : null,
    types: INSTALL_TYPES.filter((type) => counts.has(type)).map((type) => {
      const entry = counts.get(type);
      const reasons = entry.skills === 0
        ? [...new Set(plan.skipped.filter((skipped) => skipped.type === type).map((skipped) => skipped.reason))]
        : [];
      return { ...entry, flag: `--${INSTALL_TYPE_FLAGS[type]}`, ...(reasons.length ? { reasons } : {}) };
    })
  };
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function formatInstallTypes(summary) {
  const lines = [`${summary.package.id}@${summary.package.version} has these context module types:`];
  if (summary.types.length === 0) lines.push("  (none)");
  const rows = summary.types.map((entry) => [
    entry.type,
    plural(entry.modules, "module") + (entry.bundled > 0 ? ` (${entry.bundled} bundled)` : ""),
    entry.skills === 0 ? "no skills" : plural(entry.skills, "skill"),
    entry.flag + (entry.reasons ? `  (${entry.reasons.join("; ")})` : "")
  ]);
  const widths = [0, 1, 2].map((column) => Math.max(...rows.map((row) => row[column].length)));
  for (const row of rows) {
    lines.push(`  ${row.slice(0, 3).map((cell, column) => cell.padEnd(widths[column])).join("  ")}  ${row[3]}`);
  }
  if (summary.recorded_types) lines.push(`Recorded in ${INSTALL_LOCK_FILE}: ${summary.recorded_types.join(", ")}`);
  return lines.join("\n");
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

const SEEDSPEC_SKILL_OWNER = "the seedspec skill (seedspec skill install)";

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

async function projectState(projectDirectory) {
  const file = path.join(projectDirectory, DEFAULT_PROJECT_FILE);
  if (!(await pathExists(file))) return { optionalPackages: [], profile: null };
  const project = await loadProject(file);
  return { optionalPackages: project.optional_packages, profile: project.profile };
}

function selectedHarnesses(harnesses, previous) {
  const selected = harnesses.length > 0
    ? harnesses
    : (previous?.harnesses?.length ? previous.harnesses : [...DEFAULT_INSTALL_HARNESSES]);
  return [...new Set([...(previous?.harnesses ?? []), ...selected])].sort();
}

async function writeLockFile(file, lock) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(sortKeys(lock), null, 2)}\n`, "utf8");
}

export async function installPackage(input, {
  directory = process.cwd(),
  harnesses = [],
  types,
  force = false,
  dryRun = false
} = {}) {
  if (typeof input !== "string" || input === "-") {
    throw installError("seedspec install requires a package directory or SPEC.md path, not stdin", "INVALID_ARGUMENTS");
  }
  if (!Array.isArray(types) || types.length === 0) {
    throw installError(
      `Name the module types to install (${INSTALL_TYPES.join(", ")}, or all)`,
      "INSTALL_TYPES_REQUIRED"
    );
  }
  const selectedTypes = normalizeInstallTypes(types);
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  const record = await validatePackage(input);
  const plan = await planInstall(record, { ...(await projectState(projectDirectory)), types: selectedTypes });
  const previous = lock.packages[plan.package.id];
  const harnessList = selectedHarnesses(harnesses, previous);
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
  changes.push(...removed.map((name) => ({ name, change: "removed", type: previousSkills[name].type })));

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
    types: plan.types,
    previous_types: previous ? (previous.types ?? null) : null,
    legacy_lock: Boolean(previous && !Array.isArray(previous.types)),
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
    types: plan.types,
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
  let change = !previous ? "added" : previous.digest === digest ? "unchanged" : "updated";
  if (change === "unchanged") {
    for (const base of directories) {
      if (await installedDigest(path.join(projectDirectory, base, SEEDSPEC_SKILL_NAME)) !== digest) change = "restored";
    }
  }
  const taken = owners(lock, null, { includeSeedSpecSkill: false });
  const conflicts = [];
  for (const base of directories) {
    const key = `${base}/${SEEDSPEC_SKILL_NAME}`;
    if (taken.has(key)) conflicts.push(`${key} belongs to ${taken.get(key)}`);
    else if (!force && !previous && await pathExists(path.join(projectDirectory, base, SEEDSPEC_SKILL_NAME))) {
      conflicts.push(`${key} already exists and is not recorded in ${INSTALL_LOCK_FILE} (use --force to replace it)`);
    }
  }
  if (conflicts.length > 0) {
    throw installError("Install would overwrite skills it does not own", "SKILL_EXISTS", conflicts);
  }
  const result = {
    skill: { name: SEEDSPEC_SKILL_NAME, digest, version },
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

async function installedDigest(target) {
  if (!(await pathExists(target))) return null;
  try {
    return computeFileSetDigest(await collectModuleFiles(target));
  } catch {
    return null;
  }
}

async function installedProblems(projectDirectory, harnesses, name, digest) {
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

function selectionProblems(entry, types, plan) {
  const problems = [];
  for (const [name, skill] of Object.entries(entry.skills ?? {})) {
    if (!types.includes(skill.type)) problems.push(`${name} has type ${skill.type}, which is not a recorded type`);
  }
  for (const skill of plan.skills) {
    const locked = entry.skills?.[skill.name];
    if (!locked) {
      problems.push(`${skill.name} [${skill.type}] is not installed, but the package produces it for the recorded types (run seedspec install sync)`);
    } else if (locked.digest !== skill.digest) {
      problems.push(`${skill.name} no longer matches what the package produces for the recorded types (run seedspec install sync)`);
    }
  }
  for (const name of Object.keys(entry.skills ?? {})) {
    if (!plan.skills.some((skill) => skill.name === name)) {
      problems.push(`${name} is recorded, but the package no longer produces it for the recorded types (run seedspec install sync)`);
    }
  }
  return problems;
}

export async function verifyInstall({ directory = process.cwd(), seedspecSkill = null } = {}) {
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  const state = await projectState(projectDirectory);
  const packages = [];
  for (const [id, entry] of Object.entries(lock.packages)) {
    const problems = [];
    const legacy = !Array.isArray(entry.types);
    const types = legacy ? [...LEGACY_INSTALL_TYPES] : entry.types;
    try {
      const record = await validatePackage(path.resolve(projectDirectory, entry.source));
      if (record.manifest.id !== id) problems.push(`package at ${entry.source} is now ${record.manifest.id}`);
      if (record.digest !== entry.digest) {
        problems.push(`package changed: locked ${entry.digest}; now ${record.digest} (run seedspec install sync)`);
      } else if (record.manifest.id === id) {
        problems.push(...selectionProblems(entry, types, await planInstall(record, { ...state, types })));
      }
    } catch (error) {
      problems.push(`package at ${entry.source} no longer validates: ${error.message}`);
    }
    for (const [name, skill] of Object.entries(entry.skills ?? {})) {
      problems.push(...await installedProblems(projectDirectory, entry.harnesses, name, skill.digest));
    }
    packages.push({
      id,
      version: entry.version,
      source: entry.source,
      types,
      legacy_types: legacy,
      status: problems.length ? "fail" : "pass",
      problems
    });
  }
  let skill = null;
  if (lock.seedspec_skill) {
    const locked = lock.seedspec_skill;
    const problems = await installedProblems(projectDirectory, locked.harnesses, SEEDSPEC_SKILL_NAME, locked.digest);
    if (seedspecSkill?.files) {
      const shipped = computeFileSetDigest(seedspecSkillFiles(seedspecSkill.files));
      if (shipped !== locked.digest) {
        problems.push(`this CLI ships a different seedspec skill (${shipped}); run seedspec install sync`);
      }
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

export async function syncInstall({ directory = process.cwd(), dryRun = false, seedspecSkill = null } = {}) {
  const projectDirectory = path.resolve(directory);
  const lock = await readInstallLock(projectDirectory);
  const results = [];
  for (const entry of Object.values(lock.packages)) {
    results.push(await installPackage(path.resolve(projectDirectory, entry.source), {
      directory: projectDirectory,
      harnesses: entry.harnesses,
      types: Array.isArray(entry.types) ? entry.types : [...LEGACY_INSTALL_TYPES],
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

export function formatInstall(result) {
  const lines = [
    `${result.dry_run ? "Would install" : "Installed"} ${result.package.id}@${result.package.version} (${result.package.digest})`,
    `Harnesses: ${result.harnesses.join(", ")} -> ${result.directories.join(", ")}`,
    `Types: ${result.types.join(", ")}`
      + (result.legacy_lock ? ` (${INSTALL_LOCK_FILE} recorded no types; these are the types earlier CLIs installed)` : "")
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
  const unselected = new Map();
  for (const entry of result.skipped) {
    if (entry.not_selected) {
      const group = unselected.get(entry.type) ?? [];
      group.push(entry.package ? `${entry.package}/${entry.module}` : entry.module);
      unselected.set(entry.type, group);
      continue;
    }
    const subject = entry.module ? `${entry.module} [${entry.type}${entry.package ? ` from ${entry.package}` : ""}]` : `${entry.package} [${entry.type}]`;
    lines.push(`  not installed: ${subject} ${entry.reason}`);
  }
  for (const [type, modules] of unselected) {
    lines.push(`  not selected: ${modules.length} ${type} module${modules.length === 1 ? "" : "s"} (${modules.join(", ")}); add --${INSTALL_TYPE_FLAGS[type]}`);
  }
  for (const warning of result.warnings ?? []) lines.push(`  warning: ${warning}`);
  if (!result.dry_run) lines.push(`Lock: ${result.lock}`);
  return lines.join("\n");
}

export function formatSeedSpecSkillInstall(result) {
  const version = result.skill.version ? `CLI ${result.skill.version}, ` : "";
  const lines = [
    `${result.dry_run ? "Would install" : "Installed"} the seedspec skill (${version}${result.skill.digest})`,
    `Harnesses: ${result.harnesses.join(", ")} -> ${result.directories.join(", ")}`,
    `  ${SEEDSPEC_SKILL_NAME} [seedspec skill] ${result.change}`
  ];
  if (!result.dry_run) lines.push(`Lock: ${result.lock}`);
  return lines.join("\n");
}

export function formatInstallVerification(report) {
  if (report.packages.length === 0 && !report.seedspec_skill) return `No packages recorded in ${report.lock}`;
  const lines = [];
  for (const entry of report.packages) {
    lines.push(`${entry.status.toUpperCase()} ${entry.id}@${entry.version} (${entry.source})`);
    lines.push(`  types: ${entry.types.join(", ")}${entry.legacy_types ? " (not recorded; the types earlier CLIs installed)" : ""}`);
    for (const problem of entry.problems) lines.push(`  - ${problem}`);
  }
  if (report.seedspec_skill) {
    const skill = report.seedspec_skill;
    lines.push(`${skill.status.toUpperCase()} seedspec skill${skill.version ? ` (CLI ${skill.version})` : ""}`);
    for (const problem of skill.problems) lines.push(`  - ${problem}`);
  }
  lines.push(`Install verification: ${report.status}`);
  return lines.join("\n");
}
