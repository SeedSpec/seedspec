import { randomBytes } from "node:crypto";
import { chmod, cp, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isMap, isScalar, isSeq, parseDocument, Scalar } from "yaml";
import { SeedSpecError, formatError } from "./errors.js";
import { resolvePackageLocation, resolvePackagePath } from "./files.js";
import {
  computeFileSetDigest,
  computeSingleFileDigest,
  listPackageFiles
} from "./integrity.js";
import { validatePackage, validateSpecSource } from "./validate.js";

const EDITABLE_SCALARS = new Set([Scalar.PLAIN, Scalar.QUOTE_DOUBLE, Scalar.QUOTE_SINGLE]);

function frontmatterBounds(text, label) {
  const opening = text.match(/^---[ \t]*\r?\n/u);
  if (!opening) return null;
  const remainder = text.slice(opening[0].length);
  const closing = /^(?:---|\.\.\.)[ \t]*\r?$/mu.exec(remainder);
  if (!closing) {
    throw new SeedSpecError(`SPEC.md frontmatter is not closed: ${label}`, {
      code: "INVALID_FRONTMATTER"
    });
  }
  return { offset: opening[0].length, source: remainder.slice(0, closing.index) };
}

function parseYaml(source, label) {
  const document = parseDocument(source, { uniqueKeys: true });
  if (document.errors.length > 0) {
    throw new SeedSpecError(`Invalid YAML mapping: ${label}`, {
      code: "INVALID_YAML",
      details: document.errors.map((error) => error.message)
    });
  }
  return document;
}

function mappingValue(node, key) {
  if (!isMap(node)) return undefined;
  const pair = node.items.find((item) => isScalar(item.key) && item.key.value === key);
  return pair ? pair.value : undefined;
}

function hasKey(node, key) {
  return isMap(node) && node.items.some((item) => isScalar(item.key) && item.key.value === key);
}

function scalarValue(node, key) {
  const value = mappingValue(node, key);
  return isScalar(value) ? value.value : undefined;
}

function lineAt(text, offset) {
  let line = 1;
  for (let index = text.indexOf("\n"); index !== -1 && index < offset; index = text.indexOf("\n", index + 1)) {
    line += 1;
  }
  return line;
}

function applyEdits(text, edits) {
  const ordered = [...edits].sort((left, right) => right.start - left.start);
  let result = text;
  let limit = Infinity;
  for (const edit of ordered) {
    if (edit.end > limit) {
      throw new SeedSpecError("Re-pin edits overlap", { code: "REPIN_CONFLICT" });
    }
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
    limit = edit.start;
  }
  return result;
}

function occurrenceIndex(text, needle, position) {
  let count = 0;
  for (let index = text.indexOf(needle); index !== -1 && index < position; index = text.indexOf(needle, index + needle.length)) {
    count += 1;
  }
  return count;
}

function nthOccurrence(text, needle, occurrence) {
  let index = text.indexOf(needle);
  for (let count = 0; index !== -1 && count < occurrence; count += 1) {
    index = text.indexOf(needle, index + needle.length);
  }
  return index;
}

async function readCached(file, context) {
  if (!context.bytes.has(file)) context.bytes.set(file, await readFile(file));
  return context.bytes.get(file);
}

async function readText(file, context) {
  const bytes = await readCached(file, context);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) {
    throw new SeedSpecError(`Cannot re-pin a file that is not valid UTF-8: ${file}`, {
      code: "REPIN_UNSUPPORTED_SOURCE"
    });
  }
  return text;
}

async function overlayDigest(root, context) {
  const files = await listPackageFiles(root);
  return computeFileSetDigest(await Promise.all(files.map(async ({ absolutePath, relativePath }) => ({
    relativePath,
    content: context.overlay.has(absolutePath)
      ? Buffer.from(context.overlay.get(absolutePath), "utf8")
      : await readCached(absolutePath, context)
  }))));
}

function bundledRoot(root, declarationPath) {
  const canonical = declarationPath.split(path.sep).join("/");
  if (!canonical.startsWith("bundled-packages/") || !canonical.endsWith("/SPEC.md")) {
    throw new SeedSpecError(
      `Bundled package path must be bundled-packages/<package>/SPEC.md: ${declarationPath}`,
      { code: "INVALID_BUNDLED_PACKAGE_PATH" }
    );
  }
  return path.dirname(resolvePackagePath(root, declarationPath));
}

// Replace only the characters of the digest scalar, inside its quotes when it
// is quoted, so every other byte of the manifest source is preserved. An empty
// placeholder (`digest:` or `digest: ""`) is filled after its key.
function digestEdit(host, item, digest, label) {
  const pair = isMap(item)
    ? item.items.find((entry) => isScalar(entry.key) && entry.key.value === "digest")
    : undefined;
  const node = pair?.value;
  if (!isScalar(node) || !EDITABLE_SCALARS.has(node.type)) {
    throw new SeedSpecError(
      `Bundled package declaration needs a plain or quoted digest scalar to re-pin: ${label}`,
      {
        code: "REPIN_UNSUPPORTED_SOURCE",
        details: [pair === undefined ? "no digest key" : `digest is a ${isScalar(node) ? node.type : "non-scalar"} node`]
      }
    );
  }
  const [valueStart, valueEnd] = node.range;
  const quoted = node.type !== Scalar.PLAIN;
  if (valueEnd - valueStart > (quoted ? 2 : 0)) {
    return {
      start: host.offset + valueStart + (quoted ? 1 : 0),
      end: host.offset + valueEnd - (quoted ? 1 : 0),
      text: digest
    };
  }
  const start = host.offset + pair.key.range[0];
  const end = host.offset + valueEnd;
  const original = host.text.slice(start, end);
  return {
    start,
    end,
    text: quoted
      ? `${original.slice(0, -1)}${digest}${original.slice(-1)}`
      : `${original}${/\s$/u.test(original) ? "" : " "}${digest}`
  };
}

// Nested edits are digest replacements inside an inline child's text. A digest
// token has no characters YAML escapes or folds, so its n-th occurrence in the
// child's text is its n-th occurrence in the inline scalar's source.
function mapInlineEdits(host, item, innerText, innerEdits, label) {
  const node = mappingValue(item, "inline");
  const [scalarStart, scalarEnd] = node.range;
  const regionStart = host.offset + scalarStart;
  const region = host.text.slice(regionStart, host.offset + scalarEnd);
  const mapped = [];
  for (const edit of innerEdits) {
    const old = innerText.slice(edit.start, edit.end);
    const changed = old !== edit.text;
    const position = old && !old.includes("\n")
      ? nthOccurrence(region, old, occurrenceIndex(innerText, old, edit.start))
      : -1;
    if (position === -1) {
      if (!changed) continue;
      throw new SeedSpecError(
        `Cannot map a nested digest edit back into the inline source of ${label}`,
        {
          code: "REPIN_UNSUPPORTED_SOURCE",
          details: [`pin for ${edit.pin.id} has no verbatim digest in the inline scalar; re-pin it by hand`]
        }
      );
    }
    mapped.push({ ...edit, start: regionStart + position, end: regionStart + position + old.length });
  }
  return mapped;
}

function identityOf(primary, secondary, key) {
  if (hasKey(primary, key)) return scalarValue(primary, key);
  return scalarValue(secondary, key);
}

async function planDeclarations(host, parent, context) {
  const sequence = mappingValue(host.document.contents, "bundled_packages");
  if (!isSeq(sequence)) return { edits: [], expected: [] };
  const edits = [];
  const expected = [];
  for (const [index, item] of sequence.items.entries()) {
    if (!isMap(item)) continue;
    const declaration = item.toJS(host.document);
    const label = `${parent.id} bundled_packages[${index}] (${declaration.id})`;
    let child;
    let newDigest;
    let innerText;
    let pin;
    if (typeof declaration.inline === "string") {
      child = await planSpecSource(declaration.inline, `inline:${declaration.id}`, context);
      newDigest = computeSingleFileDigest(child.text);
      innerText = child.text;
      pin = { source: "inline", path: null, package_path: null };
      edits.push(...mapInlineEdits(host, item, declaration.inline, child.edits, label));
    } else if (typeof declaration.path === "string") {
      if (parent.root === null) {
        throw new SeedSpecError(
          `Single-file SeedSpec cannot reference external bundled package path: ${declaration.path}`,
          { code: "INVALID_SINGLE_FILE_REFERENCE" }
        );
      }
      const childRoot = bundledRoot(parent.root, declaration.path);
      child = await planDirectory(childRoot, context);
      newDigest = await overlayDigest(childRoot, context);
      pin = { source: "path", path: declaration.path, package_path: childRoot };
    } else {
      continue;
    }
    const mismatches = [
      child.id === declaration.id ? null : `id: declared ${declaration.id}; bundled ${child.id}`,
      child.version === declaration.version
        ? null
        : `version: declared ${declaration.version}; bundled ${child.version}`
    ].filter(Boolean);
    if (mismatches.length > 0) {
      context.mismatches.push(`${label}: ${mismatches.join("; ")}`);
    }
    const record = {
      parent: parent.id,
      id: declaration.id,
      version: declaration.version,
      ...pin,
      file: null,
      line: null,
      old_digest: declaration.digest ?? null,
      new_digest: newDigest,
      changed: declaration.digest !== newDigest
    };
    context.pins.push(record);
    edits.push({ ...digestEdit(host, item, newDigest, label), pin: record });
    expected.push({ index, digest: newDigest, inline: innerText });
  }
  return { edits, expected };
}

// Confirm the edited source parses to the original manifest with only the
// re-pinned digests and inline children changed.
function verifyHostEdit(host, newText, expected, label) {
  const source = host.frontmatter
    ? frontmatterBounds(newText, label)?.source
    : newText;
  const patched = host.document.toJS();
  for (const { index, digest, inline } of expected) {
    patched.bundled_packages[index].digest = digest;
    if (inline !== undefined) patched.bundled_packages[index].inline = inline;
  }
  let actual;
  try {
    actual = source === undefined ? undefined : parseYaml(source, label).toJS();
  } catch {
    actual = undefined;
  }
  if (JSON.stringify(actual) !== JSON.stringify(patched)) {
    throw new SeedSpecError(`Re-pinning would change more than digests in ${label}`, {
      code: "REPIN_UNSUPPORTED_SOURCE",
      details: ["edit the digest scalars by hand; nothing was written"]
    });
  }
}

async function planHost(host, parent, context, label) {
  if (!host) return { text: null, edits: [] };
  const { edits, expected } = await planDeclarations(host, parent, context);
  const text = applyEdits(host.text, edits);
  if (text !== host.text) verifyHostEdit(host, text, expected, label);
  return { text, edits };
}

function frontmatterHost(text, label, file) {
  const bounds = frontmatterBounds(text, label);
  if (!bounds) return { host: null, document: null };
  const document = parseYaml(bounds.source, label);
  return {
    document,
    host: hasKey(document.contents, "bundled_packages")
      ? { file, text, offset: bounds.offset, document, frontmatter: true }
      : null
  };
}

function settlePhysicalEdits(file, text, edits) {
  for (const edit of edits) {
    edit.pin.file = file;
    edit.pin.line = lineAt(text, edit.start);
  }
}

async function planSpecSource(text, label, context) {
  const { host, document } = frontmatterHost(text, label, null);
  const parent = {
    id: scalarValue(document?.contents, "id"),
    version: scalarValue(document?.contents, "version"),
    root: null
  };
  const planned = await planHost(host, parent, context, label);
  return {
    id: parent.id,
    version: parent.version,
    text: planned.text ?? text,
    host,
    edits: planned.edits
  };
}

async function planDirectory(root, context) {
  if (context.active.has(root)) {
    throw new SeedSpecError(`Bundled package cycle reaches ${root}`, {
      code: "BUNDLED_PACKAGE_CYCLE"
    });
  }
  if (context.planned.has(root)) return context.planned.get(root);
  const location = await resolvePackageLocation(root);
  const specText = await readText(location.specPath, context);
  const spec = frontmatterHost(specText, location.specPath, location.specPath);
  let base = null;
  if (location.manifestPath) {
    const baseText = await readText(location.manifestPath, context);
    const document = parseYaml(baseText, location.manifestPath);
    base = { file: location.manifestPath, text: baseText, offset: 0, document, frontmatter: false };
  }
  const specContents = spec.document?.contents;
  const baseContents = base?.document.contents;
  const host = spec.host
    ?? (hasKey(baseContents, "bundled_packages") ? base : null);
  const parent = {
    id: identityOf(specContents, baseContents, "id"),
    version: identityOf(specContents, baseContents, "version"),
    root
  };
  context.active.add(root);
  let planned;
  try {
    planned = await planHost(host, parent, context, host?.file ?? location.specPath);
  } finally {
    context.active.delete(root);
  }
  if (host) {
    settlePhysicalEdits(host.file, host.text, planned.edits);
    if (planned.text !== host.text) context.overlay.set(host.file, planned.text);
  }
  const result = { id: parent.id, version: parent.version };
  context.planned.set(root, result);
  return result;
}

function relocateMessage(error, from, to) {
  return formatError(error).split("\n").map((line) => line.replaceAll(from, to));
}

async function validateRepinned(location, changes, inputPath) {
  if (location.mode === "single-file") {
    const text = changes.get(location.specPath);
    try {
      return text === undefined
        ? await validatePackage(location.specPath)
        : await validateSpecSource(text, { label: location.specPath });
    } catch (error) {
      throw invalidResult(error, inputPath, [formatError(error)]);
    }
  }
  if (changes.size === 0) {
    try {
      return await validatePackage(location.root);
    } catch (error) {
      throw invalidResult(error, inputPath, [formatError(error)]);
    }
  }
  const scratch = await mkdtemp(path.join(os.tmpdir(), "seedspec-repin-"));
  const staged = path.join(scratch, path.basename(location.root));
  try {
    await cp(location.root, staged, { recursive: true, verbatimSymlinks: true });
    for (const [file, text] of changes) {
      await writeFile(path.join(staged, path.relative(location.root, file)), text, "utf8");
    }
    return await validatePackage(staged);
  } catch (error) {
    throw invalidResult(error, inputPath, relocateMessage(error, staged, location.root));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

function invalidResult(error, inputPath, details) {
  if (!(error instanceof SeedSpecError)) return error;
  return new SeedSpecError(`Re-pinned package does not validate; nothing was written: ${inputPath}`, {
    code: "REPIN_INVALID_RESULT",
    details
  });
}

async function commitChanges(changes, context) {
  for (const file of changes.keys()) {
    if (!(await readFile(file)).equals(context.bytes.get(file))) {
      throw new SeedSpecError(`File changed while re-pinning; nothing was written: ${file}`, {
        code: "REPIN_CONCURRENT_EDIT"
      });
    }
  }
  const staged = [];
  const renamed = [];
  try {
    for (const [file, text] of changes) {
      const temporary = path.join(
        path.dirname(file),
        `.${path.basename(file)}.repin-${randomBytes(6).toString("hex")}.tmp`
      );
      await writeFile(temporary, text, { encoding: "utf8", flag: "wx" });
      staged.push({ file, temporary });
      await chmod(temporary, (await stat(file)).mode & 0o7777);
    }
    for (const { file, temporary } of staged) {
      await rename(temporary, file);
      renamed.push(file);
    }
  } catch (error) {
    for (const file of renamed) await writeFile(file, context.bytes.get(file));
    throw error;
  } finally {
    const pending = staged.filter(({ file }) => !renamed.includes(file));
    await Promise.all(pending.map(({ temporary }) => rm(temporary, { force: true })));
  }
}

export async function repinPackage(inputPath, { check = false } = {}) {
  const location = await resolvePackageLocation(inputPath);
  const context = {
    bytes: new Map(),
    overlay: new Map(),
    active: new Set(),
    planned: new Map(),
    pins: [],
    mismatches: []
  };
  let identity;
  let digestBefore;
  if (location.mode === "directory") {
    identity = await planDirectory(location.root, context);
    digestBefore = await overlayDigest(location.root, { ...context, overlay: new Map() });
  } else {
    const text = await readText(location.specPath, context);
    const planned = await planSpecSource(text, location.specPath, context);
    identity = planned;
    if (planned.host) settlePhysicalEdits(location.specPath, text, planned.edits);
    if (planned.text !== text) context.overlay.set(location.specPath, planned.text);
    digestBefore = computeSingleFileDigest(context.bytes.get(location.specPath));
  }
  if (context.mismatches.length > 0) {
    throw new SeedSpecError("Bundled package declarations do not match their packages; nothing was written", {
      code: "BUNDLED_PACKAGE_IDENTITY_MISMATCH",
      details: context.mismatches
    });
  }
  const record = await validateRepinned(location, context.overlay, inputPath);
  const changed = context.pins.filter((pin) => pin.changed);
  if (!check && context.overlay.size > 0) await commitChanges(context.overlay, context);
  return {
    status: check
      ? (changed.length > 0 ? "drift" : "pass")
      : (changed.length > 0 ? "repinned" : "unchanged"),
    check,
    package: {
      id: identity.id,
      version: identity.version,
      path: location.root ?? location.specPath,
      digest_before: digestBefore,
      digest_after: record.digest
    },
    pins: context.pins,
    files: [...context.overlay.keys()],
    notices: changed.map((pin) => (
      `${pin.id}@${pin.version} has a new digest under the same version. Published versions keep stable digests; bump version in the package and its declaration if ${pin.version} was published.`
    ))
  };
}

export function formatRepin(report) {
  const lines = [];
  for (const pin of report.pins) {
    const label = pin.changed ? (report.check ? "DRIFT" : "REPINNED") : "OK";
    lines.push(`${label} ${pin.id}@${pin.version} (${pin.source}) in ${pin.parent}`);
    if (!pin.changed) continue;
    lines.push(
      `  file: ${pin.file}${pin.line ? `:${pin.line}` : ""}`,
      `  old: ${pin.old_digest}`,
      `  new: ${pin.new_digest}`
    );
  }
  const changed = report.pins.filter((pin) => pin.changed).length;
  const total = report.pins.length;
  const subject = `${report.package.id}@${report.package.version}`;
  if (lines.length > 0) lines.push("");
  if (report.status === "drift") {
    lines.push(`DRIFT ${changed} of ${total} pin(s) in ${subject}; run seedspec repin to update ${report.files.length} file(s)`);
  } else if (report.status === "pass") {
    lines.push(`PASS ${total} pin(s) in ${subject} match their packages`);
  } else if (report.status === "repinned") {
    lines.push(`Re-pinned ${changed} of ${total} pin(s) in ${subject}`);
    lines.push(...report.files.map((file) => `Wrote: ${file}`));
    lines.push(`Digest: ${report.package.digest_before} -> ${report.package.digest_after}`);
  } else {
    lines.push(`Unchanged: ${total} pin(s) in ${subject} already match their packages`);
  }
  lines.push(...report.notices.map((notice) => `Notice: ${notice}`));
  return lines.join("\n");
}
