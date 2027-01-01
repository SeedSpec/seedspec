import { randomBytes } from "node:crypto";
import { chmod, cp, lstat, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { protocolVersion } from "@seedspec/protocol";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import { SeedSpecError, formatError } from "./errors.js";
import { resolvePackageLocation } from "./files.js";
import { slugIdentifier } from "./init.js";
import { loadBuiltInFormats } from "./formats.js";
import { validatePackage } from "./validate.js";
import { frontmatterBounds, hasKey, parseYaml } from "./yaml-source.js";

// Entrypoint file names and the module type each one hints at in 0.5 and 0.6.
// A name is a hint, never a fact: the manifest entry's type is what counts.
const EARLIER_ENTRYPOINT_TYPES = {
  "INTENT.md": "intent",
  "SKILL.md": "skill",
  "BEHAVIOR.md": "behavior",
  "EVALUATION.md": "evaluation",
  "EVAL.md": "evaluation",
  "POLICY.md": "policy",
  "REFERENCE.md": "reference",
  "PROFILE.md": "implementation-profile",
  "DESIGN.md": "design"
};
// Names proposed for types a later family may add. They are not types here.
const LATER_ENTRYPOINTS = {
  "ASSETS.md": "asset",
  "CONNECTION.md": "connection",
  "ENVIRONMENT.md": "environment",
  "FIXTURES.md": "fixture"
};
const FAMILY_TYPES = {
  "0.5": new Set(["intent", "skill", "behavior", "evaluation", "policy", "reference", "implementation-profile"]),
  "0.6": new Set(["intent", "skill", "behavior", "evaluation", "policy", "reference", "implementation-profile", "design"])
};
const IDENTIFIER = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/u;
const MODULE_DIRECTORY = "context-modules";

function posix(value) {
  return value.split(path.sep).join("/");
}

async function readText(file) {
  const bytes = await readFile(file);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) {
    throw new SeedSpecError(`Cannot sync a manifest that is not valid UTF-8: ${file}`, {
      code: "SYNC_UNSUPPORTED_SOURCE"
    });
  }
  return { bytes, text };
}

async function loadHosts(location) {
  const spec = await readText(location.specPath);
  const bounds = frontmatterBounds(spec.text, location.specPath);
  const frontmatter = bounds
    ? {
        file: location.specPath,
        ...spec,
        offset: bounds.offset,
        source: bounds.source,
        document: parseYaml(bounds.source, location.specPath),
        kind: "frontmatter"
      }
    : null;
  let base = null;
  if (location.manifestPath) {
    const manifest = await readText(location.manifestPath);
    base = {
      file: location.manifestPath,
      ...manifest,
      offset: 0,
      source: manifest.text,
      document: parseYaml(manifest.text, location.manifestPath),
      kind: "seedspec.yaml"
    };
  }
  // SPEC.md frontmatter replaces the base manifest's arrays, so the list that
  // counts is the frontmatter's when it has one.
  const host = [frontmatter, base].find((candidate) => hasKey(candidate?.document.contents, "context_modules"))
    ?? frontmatter
    ?? base;
  if (!host) {
    throw new SeedSpecError(`SPEC.md has no frontmatter and the package has no seedspec.yaml: ${location.root}`, {
      code: "SYNC_UNSUPPORTED_SOURCE"
    });
  }
  const identity = {
    ...(base?.document.toJS() ?? {}),
    ...(frontmatter?.document.toJS() ?? {})
  };
  return { host, identity };
}

async function walk(root, relative, files) {
  let entries;
  try {
    entries = await readdir(path.join(root, relative), { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))) {
    if (entry.name.startsWith(".")) continue;
    const child = posix(path.join(relative, entry.name));
    if (entry.isDirectory()) await walk(root, child, files);
    else if (entry.isFile()) files.push(child);
  }
  return files;
}

function isInside(directory, root) {
  return directory.startsWith(`${root}/`);
}

async function frontmatterDescription(file) {
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return { description: null, note: "entrypoint is not readable" };
  }
  let bounds;
  try {
    bounds = frontmatterBounds(text, file);
  } catch {
    return { description: null, note: "frontmatter is not closed" };
  }
  if (!bounds) return { description: null, note: "entrypoint has no frontmatter" };
  const document = parseDocument(bounds.source);
  if (document.errors.length > 0) return { description: null, note: "frontmatter is not valid YAML" };
  const value = document.toJS();
  const description = value && typeof value === "object" ? value.description : undefined;
  if (typeof description === "string" && description.trim() !== "") return { description, note: null };
  return { description: null, note: "frontmatter has no description" };
}

function proposedId(directory) {
  const name = path.posix.basename(directory);
  if (IDENTIFIER.test(name) && name.length <= 160) return { id: name, from: "directory" };
  const slug = slugIdentifier(name);
  return IDENTIFIER.test(slug) && slug.length <= 160 ? { id: slug, from: "slug" } : null;
}

// From 0.7 the release's canonical_names list every built-in type's names.
async function entrypointHints(family) {
  if (FAMILY_TYPES[family]) {
    return { types: FAMILY_TYPES[family], names: EARLIER_ENTRYPOINT_TYPES, later: LATER_ENTRYPOINTS };
  }
  const { canonical_names: canonicalNames } = await loadBuiltInFormats(protocolVersion);
  const names = Object.fromEntries(Object.entries(canonicalNames)
    .flatMap(([type, files]) => files.map((file) => [file, type])));
  return { types: new Set(Object.keys(canonicalNames)), names, later: {} };
}

async function survey(root, existing, family) {
  const { types, names, later } = await entrypointHints(family);
  const declared = existing.filter((module) => typeof module?.path === "string");
  const declaredPaths = new Map(declared.map((module) => [posix(path.posix.normalize(module.path)), module]));
  const roots = declared
    .map((module) => {
      const entrypoint = posix(path.posix.normalize(module.path));
      return { id: module.id, root: path.posix.dirname(entrypoint), skill: path.posix.basename(entrypoint) === "SKILL.md" };
    })
    .filter(({ root: moduleRoot }) => moduleRoot !== MODULE_DIRECTORY);
  const skipped = [];
  const typeHints = [];
  const candidates = [];
  const files = (await walk(root, MODULE_DIRECTORY, []))
    .filter((file) => names[path.posix.basename(file)] || later[path.posix.basename(file)])
    .sort((left, right) => {
      const key = (file) => [file.split("/").length, path.posix.dirname(file), path.posix.basename(file) === "SKILL.md" ? 0 : 1, file];
      const [a, b] = [key(left), key(right)];
      for (let index = 0; index < a.length; index += 1) {
        if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
      }
      return 0;
    });

  for (const file of files) {
    const name = path.posix.basename(file);
    const directory = path.posix.dirname(file);
    const module = declaredPaths.get(file);
    const hint = names[name];
    if (module) {
      if (hint && module.type !== hint) {
        typeHints.push({ id: module.id, path: file, declared: module.type, suggested: hint });
      }
      continue;
    }
    // Files below a module root belong to that module. A skill's directory also
    // holds its own files, such as a REFERENCE.md beside SKILL.md.
    const owner = [...roots, ...candidates].find(({ root: moduleRoot, skill }) => (
      isInside(directory, moduleRoot) || (skill && directory === moduleRoot)
    ));
    if (owner) {
      skipped.push({
        path: file,
        code: "INSIDE_MODULE",
        reason: directory === owner.root
          ? `beside SKILL.md of module ${owner.id}; treated as a file of that skill`
          : `inside module ${owner.id} (${owner.root}); treated as a file of that module`
      });
      continue;
    }
    if (!hint || !types.has(hint)) {
      skipped.push({
        path: file,
        code: "NOT_A_TYPE",
        reason: `${name} suggests ${hint ?? later[name]}, which is not a type in ${family}`
      });
      continue;
    }
    if (directory === MODULE_DIRECTORY) {
      skipped.push({ path: file, code: "NO_MODULE_DIRECTORY", reason: "sits directly in context-modules/; give it its own directory to name the module" });
      continue;
    }
    const id = proposedId(directory);
    if (!id) {
      skipped.push({ path: file, code: "INVALID_ID", reason: `directory name ${path.posix.basename(directory)} does not make a valid id` });
      continue;
    }
    candidates.push({ ...id, type: hint, path: file, root: directory, skill: hint === "skill" });
  }

  const added = [];
  for (const candidate of candidates) {
    const taken = existing.find((module) => module?.id === candidate.id);
    if (taken) {
      skipped.push({
        path: candidate.path,
        code: "ID_TAKEN",
        reason: `id ${candidate.id} is already declared${taken.path ? ` for ${taken.path}` : " inline"}; add it by hand with another id`
      });
      continue;
    }
    const rivals = candidates.filter(({ id }) => id === candidate.id);
    if (rivals.length > 1) {
      skipped.push({
        path: candidate.path,
        code: "ID_COLLISION",
        reason: `id ${candidate.id} would also name ${rivals.filter((rival) => rival !== candidate).map((rival) => rival.path).join(", ")}; add these by hand`
      });
      continue;
    }
    const { description, note } = await frontmatterDescription(path.join(root, candidate.path));
    added.push({
      id: candidate.id,
      type: candidate.type,
      description: description ?? `TODO: describe ${candidate.id}`,
      path: candidate.path,
      todo: description === null,
      ...(note ? { note } : {}),
      ...(candidate.from === "slug" ? { id_from: `slug of directory ${path.posix.basename(candidate.root)}` } : {})
    });
  }

  const stale = [];
  for (const module of declared) {
    const file = path.join(root, module.path);
    let info = null;
    try {
      info = await lstat(file);
    } catch {
      info = null;
    }
    if (!info?.isFile()) stale.push({ id: module.id, path: module.path });
  }
  return { added, skipped: skipped.sort((left, right) => (left.path < right.path ? -1 : 1)), typeHints, stale };
}

function plainSafe(value) {
  if (value !== value.trim() || /[\r\n]/u.test(value)) return false;
  const document = parseDocument(`key: ${value}\n`);
  return document.errors.length === 0 && document.toJS()?.key === value;
}

function renderEntries(entries, dash, indent, newline) {
  return entries.map((entry) => [
    `${dash}id: ${entry.id}`,
    `${indent}type: ${entry.type}`,
    `${indent}description: ${plainSafe(entry.description) ? entry.description : JSON.stringify(entry.description)}`,
    `${indent}path: ${entry.path}`
  ].join(newline) + newline).join("");
}

function lineEnd(text, offset) {
  const index = text.indexOf("\n", offset);
  return index === -1 ? text.length : index + 1;
}

function unsupported(host, reason) {
  return new SeedSpecError(`Cannot add context modules to this manifest source: ${host.file}`, {
    code: "SYNC_UNSUPPORTED_SOURCE",
    details: [reason, "add the entries by hand; nothing was written"]
  });
}

// Plans one insertion into the host's YAML source. Existing entries and every
// other byte stay as written.
function planEdit(host, entries) {
  const newline = host.text.includes("\r\n") ? "\r\n" : "\n";
  const contents = host.document.contents;
  if (contents !== null && !isMap(contents)) throw unsupported(host, "the manifest is not a mapping");
  const pair = contents?.items.find((item) => isScalar(item.key) && item.key.value === "context_modules");
  const value = pair?.value ?? null;
  if (!pair) {
    const at = host.offset + host.source.length;
    const lead = host.source.length > 0 && !host.source.endsWith("\n") ? newline : "";
    return { start: at, end: at, text: `${lead}context_modules:${newline}${renderEntries(entries, "  - ", "    ", newline)}` };
  }
  const keyStart = host.offset + pair.key.range[0];
  const keyLineStart = host.text.lastIndexOf("\n", keyStart - 1) + 1;
  const keyIndent = host.text.slice(keyLineStart, keyStart);
  if (value === null || (isScalar(value) && value.value === null && value.range[0] === value.range[1])) {
    const at = lineEnd(host.text, host.offset + pair.key.range[1]);
    const lead = at === host.text.length && !host.text.endsWith("\n") ? newline : "";
    return { start: at, end: at, text: lead + renderEntries(entries, `${keyIndent}  - `, `${keyIndent}    `, newline) };
  }
  if (!isSeq(value)) throw unsupported(host, "context_modules is not a list");
  if (value.flow) {
    if (value.items.length > 0) throw unsupported(host, "context_modules is a flow list ([...]); convert it to a block list first");
    let start = host.offset + value.range[0];
    while (start > 0 && /[ \t]/u.test(host.text[start - 1])) start -= 1;
    const rendered = renderEntries(entries, `${keyIndent}  - `, `${keyIndent}    `, newline);
    return { start, end: host.offset + value.range[1], text: newline + rendered.slice(0, -newline.length) };
  }
  const first = value.items[0];
  const itemStart = host.offset + first.range[0];
  const dash = host.text.lastIndexOf("-", itemStart);
  const dashLineStart = host.text.lastIndexOf("\n", dash - 1) + 1;
  const dashIndent = host.text.slice(dashLineStart, dash);
  if (!/^[ ]*$/u.test(dashIndent)) throw unsupported(host, "the first context_modules entry has an unusual layout");
  const sameLine = !host.text.slice(dash, itemStart).includes("\n");
  const contentColumn = sameLine ? itemStart - dashLineStart : dashIndent.length + 2;
  const last = value.items.at(-1);
  const at = lineEnd(host.text, host.offset + last.range[1] - 1);
  const lead = at === host.text.length && !host.text.endsWith("\n") ? newline : "";
  const dashPrefix = `${dashIndent}-${" ".repeat(Math.max(1, contentColumn - dashIndent.length - 1))}`;
  return { start: at, end: at, text: lead + renderEntries(entries, dashPrefix, " ".repeat(contentColumn), newline) };
}

function verifyEdit(host, newText, entries) {
  let source = newText;
  if (host.kind === "frontmatter") source = frontmatterBounds(newText, host.file)?.source;
  const expected = host.document.toJS() ?? {};
  expected.context_modules = [
    ...(expected.context_modules ?? []),
    ...entries.map(({ id, type, description, path: modulePath }) => ({ id, type, description, path: modulePath }))
  ];
  let actual;
  try {
    actual = source === undefined ? undefined : parseYaml(source, host.file).toJS();
  } catch {
    actual = undefined;
  }
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw unsupported(host, "the edit would change more than the appended context_modules entries");
  }
}

function unifiedDiff(label, before, after) {
  const oldLines = before.split("\n");
  const newLines = after.split("\n");
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix
    && suffix < newLines.length - prefix
    && oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) suffix += 1;
  const context = 3;
  const start = Math.max(0, prefix - context);
  const oldEnd = Math.min(oldLines.length, oldLines.length - suffix + context);
  const newEnd = Math.min(newLines.length, newLines.length - suffix + context);
  const lines = [
    `--- ${label}`,
    `+++ ${label}`,
    `@@ -${start + 1},${oldEnd - start} +${start + 1},${newEnd - start} @@`,
    ...oldLines.slice(start, prefix).map((line) => ` ${line}`),
    ...oldLines.slice(prefix, oldLines.length - suffix).map((line) => `-${line}`),
    ...newLines.slice(prefix, newLines.length - suffix).map((line) => `+${line}`),
    ...oldLines.slice(oldLines.length - suffix, oldEnd).map((line) => ` ${line}`)
  ];
  return lines.join("\n");
}

async function validationOf(root) {
  try {
    const record = await validatePackage(root);
    return { valid: true, digest: record.digest, error: null };
  } catch (error) {
    if (!(error instanceof SeedSpecError)) throw error;
    return { valid: false, digest: null, error: formatError(error) };
  }
}

async function validateStaged(location, file, text) {
  const scratch = await mkdtemp(path.join(os.tmpdir(), "seedspec-modules-sync-"));
  const staged = path.join(scratch, path.basename(location.root));
  try {
    await cp(location.root, staged, { recursive: true, verbatimSymlinks: true });
    await writeFile(path.join(staged, path.relative(location.root, file)), text, "utf8");
    const result = await validationOf(staged);
    return result.error ? { ...result, error: result.error.replaceAll(staged, location.root) } : result;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function commit(host, text) {
  if (!(await readFile(host.file)).equals(host.bytes)) {
    throw new SeedSpecError(`File changed while syncing modules; nothing was written: ${host.file}`, {
      code: "SYNC_CONCURRENT_EDIT"
    });
  }
  const temporary = path.join(
    path.dirname(host.file),
    `.${path.basename(host.file)}.modules-sync-${randomBytes(6).toString("hex")}.tmp`
  );
  try {
    await writeFile(temporary, text, { encoding: "utf8", flag: "wx" });
    await chmod(temporary, (await stat(host.file)).mode & 0o7777);
    await rename(temporary, host.file);
  } finally {
    await rm(temporary, { force: true });
  }
}

// Proposes context_modules entries for module entrypoints under
// context-modules/ that the manifest does not declare. It never changes or
// removes an existing entry. With write, it appends the entries in place.
export async function syncModules(inputPath, { write = false, allowTodo = false } = {}) {
  const location = await resolvePackageLocation(inputPath);
  if (location.mode !== "directory") {
    throw new SeedSpecError("seedspec module sync needs a package directory; a single-file package has no context-modules/", {
      code: "INVALID_ARGUMENTS"
    });
  }
  const { host, identity } = await loadHosts(location);
  const existing = Array.isArray(host.document.toJS()?.context_modules) ? host.document.toJS().context_modules : [];
  const family = typeof identity.target_protocol === "string" ? identity.target_protocol : protocolVersion;
  const { added, skipped, typeHints, stale } = await survey(location.root, existing, family);
  const todos = added.filter(({ todo }) => todo).map(({ id }) => id);
  let newText = host.text;
  if (added.length > 0) {
    const edit = planEdit(host, added);
    newText = host.text.slice(0, edit.start) + edit.text + host.text.slice(edit.end);
    verifyEdit(host, newText, added);
  }
  const label = posix(path.relative(location.root, host.file));
  const before = await validationOf(location.root);
  const after = added.length > 0 ? await validateStaged(location, host.file, newText) : before;
  const report = {
    status: added.length === 0 ? "in-sync" : (write ? "written" : "proposed"),
    write,
    family,
    package: { id: identity.id ?? null, version: identity.version ?? null, path: location.root },
    manifest: { file: host.file, source: host.kind },
    declared: existing.length,
    added,
    skipped,
    type_hints: typeHints,
    stale,
    todos,
    diff: added.length > 0 ? unifiedDiff(label, host.text, newText) : null,
    validation: { before, after }
  };
  if (!write || added.length === 0) return report;
  if (todos.length > 0 && !allowTodo) {
    throw new SeedSpecError("Some proposed modules have no frontmatter description; nothing was written", {
      code: "SYNC_TODO_DESCRIPTION",
      details: [
        ...todos.map((id) => `${id}: add a description to its entrypoint frontmatter`),
        "or pass --allow-todo to write TODO descriptions"
      ]
    });
  }
  if (before.valid && !after.valid) {
    throw new SeedSpecError("The synced package would not validate; nothing was written", {
      code: "SYNC_INVALID_RESULT",
      details: [after.error]
    });
  }
  await commit(host, newText);
  return report;
}

export function formatModuleSync(report) {
  const subject = `${report.package.id ?? "package"}@${report.package.version ?? "?"}`;
  const lines = [`Manifest: ${report.manifest.file} (${report.manifest.source} context_modules)`];
  if (report.diff) lines.push("", report.diff, "");
  if (report.status === "in-sync") {
    lines.push(`In sync: every module entrypoint under context-modules/ is declared in ${subject}`);
  } else if (report.status === "proposed") {
    lines.push(`Would add ${report.added.length} module(s) to ${subject}; ${report.declared} declared entr${report.declared === 1 ? "y" : "ies"} unchanged`);
  } else {
    lines.push(`Added ${report.added.length} module(s) to ${subject}; ${report.declared} declared entr${report.declared === 1 ? "y" : "ies"} unchanged`);
    lines.push(`Wrote: ${report.manifest.file}`);
  }
  for (const entry of report.added) {
    if (entry.todo) lines.push(`TODO: ${entry.id}: ${entry.note}; --write refuses it without --allow-todo`);
    if (entry.id_from) lines.push(`Note: ${entry.id}: id is the ${entry.id_from}`);
  }
  for (const item of report.skipped) lines.push(`Skipped: ${item.path}: ${item.reason}`);
  for (const item of report.stale) lines.push(`Stale: ${item.id}: ${item.path} does not exist; left as is`);
  for (const item of report.type_hints) {
    lines.push(`Warning: ${item.id} declares type ${item.declared}; file name ${path.posix.basename(item.path)} suggests ${item.suggested} (names are hints; left as is)`);
  }
  const { before, after } = report.validation;
  if (report.status === "in-sync") {
    lines.push(`Validates: ${before.valid ? "yes" : `no (${before.error.split("\n")[0]})`}`);
  } else {
    lines.push(`Validates after sync: ${after.valid ? "yes" : `no (${after.error.split("\n")[0]})`}`);
  }
  if (report.status === "proposed") lines.push("Dry run: nothing written; pass --write to apply");
  return lines.join("\n");
}
