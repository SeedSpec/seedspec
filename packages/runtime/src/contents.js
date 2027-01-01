import { readFile } from "node:fs/promises";
import path from "node:path";
import { isHiddenPath, listPackageFiles } from "./integrity.js";

// Content facts for hosts and reviewers. They never change validity: a package
// may carry binaries, executables, and archives. Detection reads bytes only;
// file names and permission bits are hints the package digest does not cover.

const EXECUTABLE_LABELS = {
  elf: "ELF",
  "mach-o": "Mach-O",
  "mach-o-universal": "Mach-O universal",
  pe: "PE",
  mz: "MZ (DOS)",
  wasm: "WebAssembly",
  "java-class": "Java class"
};
const ARCHIVE_LABELS = {
  zip: "zip",
  tar: "tar",
  gzip: "gzip",
  "7z": "7z",
  xz: "xz",
  zstd: "zstd",
  bzip2: "bzip2"
};
const DATA_LABELS = {
  png: "PNG image",
  jpeg: "JPEG image",
  gif: "GIF image",
  webp: "WebP image",
  pdf: "PDF document"
};
const MACH_O_THIN = [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe];
// Java class files share 0xCAFEBABE with universal Mach-O; a class file's
// next four bytes hold its version, at least 45, while a universal binary
// holds a small architecture count there.
const FIRST_JAVA_MAJOR = 45;

function startsWith(bytes, signature, offset = 0) {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

function uint32(bytes, offset, littleEndian = false) {
  if (bytes.length < offset + 4) return null;
  return littleEndian ? bytes.readUInt32LE(offset) : bytes.readUInt32BE(offset);
}

function executableKind(bytes) {
  if (startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46])) return "elf";
  const magic = uint32(bytes, 0);
  if (MACH_O_THIN.includes(magic)) return "mach-o";
  if (magic === 0xcafebabe || magic === 0xcafebabf) {
    const next = uint32(bytes, 4);
    if (magic === 0xcafebabe && next !== null && next >= FIRST_JAVA_MAJOR) return "java-class";
    if (next !== null && next > 0) return "mach-o-universal";
  }
  if (startsWith(bytes, [0x00, 0x61, 0x73, 0x6d])) return "wasm";
  if (startsWith(bytes, [0x4d, 0x5a])) {
    const offset = uint32(bytes, 0x3c, true);
    return offset !== null && startsWith(bytes, [0x50, 0x45, 0x00, 0x00], offset) ? "pe" : "mz";
  }
  return null;
}

function archiveKind(bytes) {
  if (
    startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])
    || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])
    || startsWith(bytes, [0x50, 0x4b, 0x07, 0x08])
  ) return "zip";
  if (startsWith(bytes, [0x75, 0x73, 0x74, 0x61, 0x72], 257)) return "tar";
  if (startsWith(bytes, [0x1f, 0x8b])) return "gzip";
  if (startsWith(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return "7z";
  if (startsWith(bytes, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return "xz";
  if (startsWith(bytes, [0x28, 0xb5, 0x2f, 0xfd])) return "zstd";
  if (startsWith(bytes, [0x42, 0x5a, 0x68])) return "bzip2";
  return null;
}

function dataKind(bytes) {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return "gif";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "webp";
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "pdf";
  return null;
}

function isBinary(bytes) {
  if (bytes.includes(0)) return true;
  return !Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes);
}

// Classifies one file by its bytes. Executables and archives are checked only
// among binary files, so a text file that happens to begin with "MZ" or "PK"
// stays text.
export function classifyContent(bytes) {
  if (!isBinary(bytes)) {
    if (startsWith(bytes, [0x23, 0x21])) {
      const line = bytes.subarray(0, Math.min(bytes.length, 256)).toString("utf8").split(/\r?\n/u)[0];
      return { class: "script", kind: "script", interpreter: line.slice(2).trim() };
    }
    return { class: "text", kind: "text" };
  }
  const executable = executableKind(bytes);
  if (executable) return { class: "executable", kind: executable };
  const archive = archiveKind(bytes);
  if (archive) return { class: "archive", kind: archive };
  return { class: "binary", kind: dataKind(bytes) ?? "unknown" };
}

export function describeKind(entry) {
  if (entry.class === "executable") return `executable (${EXECUTABLE_LABELS[entry.kind]})`;
  if (entry.class === "archive") return `archive (${ARCHIVE_LABELS[entry.kind]}), contents not inspected`;
  if (entry.class === "script") return `script (#!${entry.interpreter})`;
  return DATA_LABELS[entry.kind] ?? "binary (unrecognized)";
}

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function isWithin(file, directory) {
  return directory === "" || file.startsWith(`${directory}/`);
}

// Every directory package in the tree with its root relative to the top root,
// deepest first so a file is attributed to the package that holds it.
function packageScopes(record, topRoot, parent = null, scopes = []) {
  if (record.root === null) return scopes;
  const prefix = toPosix(path.relative(topRoot, record.root));
  const bundled = parent !== null;
  const modules = (record.manifest.context_modules ?? [])
    .filter((module) => module.path)
    .map((module) => {
      const entrypoint = toPosix(path.join(prefix, module.path));
      return { id: module.id, entrypoint, root: toPosix(path.dirname(entrypoint)) };
    });
  const formats = (record.manifest.context_modules ?? [])
    .filter((module) => module.format?.path)
    .map((module) => ({ id: module.id, file: toPosix(path.join(prefix, module.format.path)) }));
  const manifests = [toPosix(path.join(prefix, "SPEC.md")), toPosix(path.join(prefix, "seedspec.yaml"))];
  scopes.push({ prefix, id: record.manifest.id, bundled, modules, formats, manifests });
  for (const edge of record.bundledPackages) packageScopes(edge.record, topRoot, record, scopes);
  return scopes;
}

function locate(file, scopes) {
  const scope = scopes
    .filter(({ prefix }) => isWithin(file, prefix))
    .sort((left, right) => right.prefix.length - left.prefix.length)[0];
  const packageFields = !scope.bundled
    ? { package: null, package_path: null }
    : { package: scope.id, package_path: scope.prefix };
  const where = !scope.bundled ? "package root" : `bundled package ${scope.id} (${scope.prefix})`;
  if (scope.manifests.includes(file)) {
    return { ...packageFields, module: null, module_root: null, role: "manifest", label: `${where}, manifest` };
  }
  const format = scope.formats.find((entry) => entry.file === file);
  if (format) {
    return { ...packageFields, module: format.id, module_root: null, role: "format", label: `${where}, format file of module ${format.id}` };
  }
  const contextModules = toPosix(path.join(scope.prefix, "context-modules"));
  const owners = scope.modules
    .filter((module) => module.entrypoint === file || (module.root !== contextModules && isWithin(file, module.root)))
    .sort((left, right) => right.root.length - left.root.length);
  const deepest = owners.filter(({ root }) => root === owners[0]?.root);
  if (deepest.length > 0) {
    const ids = deepest.map(({ id }) => id).join(", ");
    return {
      ...packageFields,
      module: ids,
      module_root: deepest[0].root,
      role: "module",
      label: scope.bundled ? `${where}, module ${ids} (${deepest[0].root})` : `module ${ids} (${deepest[0].root})`
    };
  }
  return { ...packageFields, module: null, module_root: null, role: "unreferenced", label: `${where} / unreferenced` };
}

function summarize(files, hidden) {
  const count = (name) => files.filter((entry) => entry.class === name).length;
  return {
    binary_files: files.filter((entry) => entry.binary).length,
    executables: count("executable"),
    archives: count("archive"),
    scripts: count("script"),
    hidden_files: hidden.length
  };
}

// Scans every file of a validated package tree, bundled children included,
// with paths relative to the top root. A single-file package is its SPEC.md.
export async function scanPackageContents(record) {
  let sources;
  if (record.root === null) {
    sources = [{ relativePath: path.basename(record.specPath), bytes: record.sourceBytes ?? Buffer.alloc(0), location: null }];
  } else {
    const scopes = packageScopes(record, record.root);
    sources = await Promise.all((await listPackageFiles(record.root, { hidden: { any: true } })).map(async ({ absolutePath, relativePath }) => ({
      relativePath,
      bytes: await readFile(absolutePath),
      location: locate(relativePath, scopes)
    })));
  }
  const files = [];
  const hidden = [];
  for (const { relativePath, bytes, location } of sources) {
    if (location && isHiddenPath(relativePath)) hidden.push({ path: relativePath, size: bytes.length, location });
    const classified = classifyContent(bytes);
    if (classified.class === "text") continue;
    files.push({
      path: relativePath,
      size: bytes.length,
      binary: classified.class !== "script",
      class: classified.class,
      kind: classified.kind,
      ...(classified.interpreter !== undefined ? { interpreter: classified.interpreter } : {}),
      description: describeKind(classified),
      location: location ?? { package: null, package_path: null, module: null, module_root: null, role: "manifest", label: "single-file package" }
    });
  }
  return { ...summarize(files, hidden), files, hidden };
}

export function contentWarnings(contents) {
  const warnings = [];
  if (contents.binary_files > 0) warnings.push({ code: "CONTAINS_BINARY_FILES", count: contents.binary_files, message: "contains binary files" });
  if (contents.executables > 0) warnings.push({ code: "CONTAINS_EXECUTABLES", count: contents.executables, message: "contains executables" });
  if (contents.archives > 0) warnings.push({ code: "CONTAINS_ARCHIVES", count: contents.archives, message: "contains archives, contents not inspected" });
  if (contents.hidden_files > 0) warnings.push({ code: "CONTAINS_HIDDEN_FILES", count: contents.hidden_files, message: "contains hidden files (dot paths)" });
  return warnings;
}

function fileLine(entry) {
  return `  ${entry.path}  ${entry.size} bytes  ${entry.description}  ${entry.location.label}`;
}

export function formatContents(contents, { verbose = false } = {}) {
  const lines = [];
  if (!contents) return lines;
  if (contents.binary_files > 0) lines.push(`Contains binary files: ${contents.binary_files}`);
  if (contents.executables > 0) lines.push(`Contains executables: ${contents.executables}`);
  if (contents.archives > 0) lines.push(`Contains archives (contents not inspected): ${contents.archives}`);
  if (contents.scripts > 0) lines.push(`Scripts (text with #!, not executables): ${contents.scripts}`);
  if (contents.hidden_files > 0) lines.push(`Hidden files (dot paths): ${contents.hidden_files}`);
  if (!verbose) return lines;
  const binary = contents.files.filter((entry) => entry.binary);
  const scripts = contents.files.filter((entry) => !entry.binary);
  const hidden = contents.hidden ?? [];
  if (binary.length > 0) lines.push("Binary files:", ...binary.map(fileLine));
  if (scripts.length > 0) lines.push("Scripts:", ...scripts.map(fileLine));
  if (hidden.length > 0) {
    lines.push("Hidden files:", ...hidden.map((entry) => `  ${entry.path}  ${entry.size} bytes  ${entry.location.label}`));
  }
  return lines;
}
