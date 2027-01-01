import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { SeedSpecError } from "./errors.js";

export function lexicalCompare(left, right) {
  return Buffer.compare(Buffer.from(left, "utf8"), Buffer.from(right, "utf8"));
}

const PORTABLE_PATH = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/u;
const PORTABLE_SEGMENT = /^\.?[A-Za-z0-9][A-Za-z0-9._-]*$/u;

export function isPortablePath(relativePath) {
  return PORTABLE_PATH.test(relativePath);
}

export function isHiddenPath(relativePath) {
  return relativePath.split("/").some((segment) => segment.startsWith("."));
}

// A hidden path (a segment that starts with a dot) is portable only where the
// policy allows it: under one of its roots, or anywhere when any is true.
function hiddenPathAllowed(relativePath, hidden) {
  if (!hidden || !relativePath.split("/").every((segment) => PORTABLE_SEGMENT.test(segment))) return false;
  return hidden.any === true
    || (hidden.roots ?? []).some((root) => relativePath.startsWith(`${root}/`));
}

function assertPortablePath(relativePath, seenFoldedPaths, hidden) {
  if (!PORTABLE_PATH.test(relativePath) && !hiddenPathAllowed(relativePath, hidden)) {
    const dotted = hidden?.explain
      && relativePath.split("/").every((segment) => PORTABLE_SEGMENT.test(segment));
    throw new SeedSpecError(dotted
      ? `Hidden path (dot path) is allowed only inside a context module's directory: ${relativePath}`
      : `Package path is not portable ASCII: ${relativePath}`, {
      code: "UNSAFE_PACKAGE_CONTENT"
    });
  }

  const folded = relativePath.toLowerCase();
  const existing = seenFoldedPaths.get(folded);
  if (existing && existing !== relativePath) {
    throw new SeedSpecError(`Package contains case-colliding paths: ${existing}, ${relativePath}`, {
      code: "UNSAFE_PACKAGE_CONTENT"
    });
  }
  seenFoldedPaths.set(folded, relativePath);
}

async function collectFiles(root, current, files, seenFoldedPaths, hidden) {
  const entries = (await readdir(current, { withFileTypes: true }))
    .sort((left, right) => lexicalCompare(left.name, right.name));

  for (const entry of entries) {
    const absolutePath = path.join(current, entry.name);
    const relativePath = path.relative(root, absolutePath).split(path.sep).join("/");
    assertPortablePath(relativePath, seenFoldedPaths, hidden);
    const info = await lstat(absolutePath);

    if (info.isSymbolicLink()) {
      throw new SeedSpecError(`SeedSpec packages must not contain symbolic links: ${relativePath}`, {
        code: "UNSAFE_PACKAGE_CONTENT"
      });
    }
    if (info.isDirectory()) {
      await collectFiles(root, absolutePath, files, seenFoldedPaths, hidden);
    } else if (info.isFile()) {
      files.push({ absolutePath, relativePath });
    } else {
      throw new SeedSpecError(`SeedSpec packages may contain only regular files and directories: ${relativePath}`, {
        code: "UNSAFE_PACKAGE_CONTENT"
      });
    }
  }
}

function digestCollectedFiles(files) {
  files.sort((left, right) => lexicalCompare(left.relativePath, right.relativePath));

  const packageHash = createHash("sha256");
  for (const file of files) {
    const fileDigest = createHash("sha256").update(file.content).digest("hex");
    packageHash.update(file.relativePath, "utf8");
    packageHash.update("\0", "utf8");
    packageHash.update(fileDigest, "ascii");
    packageHash.update("\n", "utf8");
  }

  return `sha256:${packageHash.digest("hex")}`;
}

export function computeFileSetDigest(files) {
  return digestCollectedFiles(files.map(({ relativePath, content }) => ({ relativePath, content })));
}

export function computeSingleFileDigest(source) {
  const content = typeof source === "string"
    ? Buffer.from(source, "utf8")
    : Buffer.from(source);
  return digestCollectedFiles([{ relativePath: "SPEC.md", content }]);
}

// hidden: null refuses every dot path; { roots, explain } allows them under
// the listed roots; { any: true } lists a tree that was already validated.
export async function listPackageFiles(root, { hidden = null } = {}) {
  const files = [];
  await collectFiles(root, root, files, new Map(), hidden);
  return files;
}

async function collectedDirectoryFiles(root, options) {
  const rootInfo = await lstat(root);
  if (rootInfo.isSymbolicLink()) {
    throw new SeedSpecError("A SeedSpec package root must not be a symbolic link", {
      code: "UNSAFE_PACKAGE_CONTENT"
    });
  }
  if (rootInfo.isFile()) {
    return [{ relativePath: "SPEC.md", content: await readFile(root) }];
  }
  if (!rootInfo.isDirectory()) {
    throw new SeedSpecError(`SeedSpec packages may contain only regular files and directories: ${root}`, {
      code: "UNSAFE_PACKAGE_CONTENT"
    });
  }

  const files = await listPackageFiles(root, options);
  return Promise.all(files.map(async (file) => ({
    relativePath: file.relativePath,
    content: await readFile(file.absolutePath)
  })));
}

export async function computePackageDigest(root, options = {}) {
  return digestCollectedFiles(await collectedDirectoryFiles(root, options));
}
