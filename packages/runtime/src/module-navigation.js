import { SeedSpecError } from "./errors.js";
import { MODULE_TYPES, collectModules, findModule, loadModuleContent, moduleTypeFromWord } from "./module-tree.js";
import { validatePackage } from "./validate.js";

function packageSummary(record) {
  return { id: record.manifest.id, name: record.manifest.name, version: record.manifest.version, digest: record.digest };
}

function formatId(format) {
  if (!format) return null;
  return format.version ? `${format.id}/${format.version}` : format.id;
}

function describe(entry) {
  const { module } = entry;
  return {
    ref: entry.ref,
    id: module.id,
    type: module.type,
    description: module.description,
    ...(entry.path ? { path: entry.path } : { inline: true }),
    ...(entry.package ? { package: entry.package } : {}),
    ...(entry.optional_disabled ? { optional_package: true } : {}),
    ...(module.format ? { format: formatId(module.format) } : {}),
    ...(module.applies_to ? { applies_to: module.applies_to } : {})
  };
}

function appliesAt(module, stage) {
  const stages = module.applies_to?.stages;
  return !stages || stages.includes(stage);
}

export async function listModules(input, { type = null, stage = null } = {}) {
  const record = await validatePackage(input);
  const wanted = type ? moduleTypeFromWord(type) : null;
  const modules = collectModules(record)
    .filter((entry) => !wanted || entry.module.type === wanted)
    .filter((entry) => !stage || appliesAt(entry.module, stage))
    .map(describe);
  return { package: packageSummary(record), filters: { type: wanted, stage }, modules };
}

function requireModule(record, ref) {
  const entries = collectModules(record);
  const entry = findModule(entries, ref);
  if (!entry) {
    const matches = entries.filter((candidate) => candidate.module.id === ref).map((candidate) => candidate.ref);
    throw new SeedSpecError(
      matches.length > 1
        ? `${ref} names several modules; use one of ${matches.join(", ")}`
        : `${ref} is not a context module of ${record.manifest.id} (list them with seedspec module list)`,
      { code: "UNKNOWN_MODULE" }
    );
  }
  return entry;
}

export async function showModule(input, ref) {
  const record = await validatePackage(input);
  const entry = requireModule(record, ref);
  const loaded = await loadModuleContent(entry.record, entry.module);
  return {
    package: packageSummary(record),
    module: describe(entry),
    entrypoint: loaded.text,
    files: loaded.companions.map((file) => ({ path: file.relativePath, bytes: file.content.length }))
  };
}

// Validation already enforces every built-in format, so a package that
// validates has no invalid module; this reports each module's format status.
export async function verifyModules(input, ref = null) {
  const record = await validatePackage(input);
  const statuses = new Map();
  const walk = (current, chain) => {
    for (const format of current.moduleFormats ?? []) statuses.set([...chain, format.id].join("/"), format);
    for (const { record: child } of current.bundledPackages ?? []) walk(child, [...chain, child.manifest.id]);
  };
  walk(record, []);
  const entries = ref ? [requireModule(record, ref)] : collectModules(record);
  const modules = entries.map((entry) => {
    const format = statuses.get(entry.ref);
    return {
      ref: entry.ref,
      type: entry.module.type,
      format: format?.format ?? formatId(entry.module.format) ?? null,
      status: format?.status ?? "no format declared",
      warnings: format?.warnings ?? []
    };
  });
  return { status: "valid", package: packageSummary(record), modules };
}

export function formatModuleList(listing) {
  const bundled = listing.modules.filter((module) => module.package).length;
  const filters = [listing.filters.type && `type ${listing.filters.type}`, listing.filters.stage && `stage ${listing.filters.stage}`]
    .filter(Boolean);
  const lines = [`${listing.package.id}@${listing.package.version}: ${listing.modules.length} context module${listing.modules.length === 1 ? "" : "s"}`
    + (bundled > 0 ? ` (${bundled} in bundled packages)` : "")
    + (filters.length > 0 ? `, ${filters.join(", ")}` : "")];
  const rank = (type) => (MODULE_TYPES.includes(type) ? MODULE_TYPES.indexOf(type) : MODULE_TYPES.length);
  const types = [...new Set(listing.modules.map((module) => module.type))].sort((left, right) => rank(left) - rank(right));
  for (const type of types) {
    const group = listing.modules.filter((module) => module.type === type);
    lines.push(`${type} (${group.length})`);
    for (const module of group) {
      const notes = [module.format, module.optional_package && "optional package", module.applies_to?.stages && `stages: ${module.applies_to.stages.join(", ")}`]
        .filter(Boolean);
      lines.push(`  ${module.ref}  ${module.path ?? "(inline)"}${notes.length ? `  [${notes.join("; ")}]` : ""}`);
      lines.push(`    ${module.description}`);
    }
  }
  return lines.join("\n");
}

export function formatModuleShow(shown) {
  const { module } = shown;
  const lines = [
    `${module.ref} [${module.type}] in ${shown.package.id}@${shown.package.version}`,
    `Description: ${module.description}`,
    `Entrypoint: ${module.path ?? "inline in the manifest"}`
  ];
  if (module.format) lines.push(`Format: ${module.format}`);
  if (module.applies_to) lines.push(`Applies to: ${JSON.stringify(module.applies_to)}`);
  lines.push(shown.files.length > 0 ? "Files beside the entrypoint:" : "Files beside the entrypoint: none");
  for (const file of shown.files) lines.push(`  ${file.path} (${file.bytes} bytes)`);
  lines.push("", shown.entrypoint.trimEnd());
  return lines.join("\n");
}

export function formatModuleVerification(report) {
  const lines = [`Valid SeedSpec package: ${report.package.id}@${report.package.version}`, `Digest: ${report.package.digest}`];
  for (const module of report.modules) {
    lines.push(`  ${module.ref} [${module.type}] ${module.format ? `${module.format}: ` : ""}${module.status}`);
    for (const warning of module.warnings) lines.push(`    warning: ${warning}`);
  }
  return lines.join("\n");
}
