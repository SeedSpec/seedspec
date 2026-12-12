import { lstat, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { SeedSpecError } from "./errors.js";

async function lstatExists(filePath) {
  try {
    return await lstat(filePath);
  } catch {
    return null;
  }
}

async function resolveDirectoryPackage(root) {
  const rootInfo = await lstatExists(root);
  if (!rootInfo) {
    throw new SeedSpecError(`Package path does not exist: ${root}`, {
      code: "PACKAGE_NOT_FOUND"
    });
  }
  if (rootInfo.isSymbolicLink()) {
    throw new SeedSpecError("A SeedSpec package root must not be a symbolic link", {
      code: "UNSAFE_PACKAGE_CONTENT"
    });
  }
  const specPath = path.join(root, "SPEC.md");
  const specInfo = await lstatExists(specPath);
  if (specInfo?.isSymbolicLink()) {
    throw new SeedSpecError("SeedSpec packages must not contain symbolic links: SPEC.md", {
      code: "UNSAFE_PACKAGE_CONTENT"
    });
  }
  if (!specInfo?.isFile()) {
    throw new SeedSpecError(`SeedSpec package requires SPEC.md: ${root}`, {
      code: "MISSING_SPEC"
    });
  }
  const candidateManifestPath = path.join(root, "seedspec.yaml");
  const manifestInfo = await lstatExists(candidateManifestPath);
  if (manifestInfo?.isSymbolicLink()) {
    throw new SeedSpecError("SeedSpec packages must not contain symbolic links: seedspec.yaml", {
      code: "UNSAFE_PACKAGE_CONTENT"
    });
  }
  if (manifestInfo && !manifestInfo.isFile()) {
    throw new SeedSpecError(`Root seedspec.yaml must be a file: ${candidateManifestPath}`, {
      code: "INVALID_MANIFEST_SOURCE"
    });
  }

  return {
    mode: "directory",
    root,
    specPath,
    manifestPath: manifestInfo ? candidateManifestPath : null
  };
}

export async function resolvePackageLocation(inputPath) {
  const absolute = path.resolve(inputPath);
  let info;

  try {
    info = await lstat(absolute);
  } catch {
    throw new SeedSpecError(`Package path does not exist: ${inputPath}`, {
      code: "PACKAGE_NOT_FOUND"
    });
  }

  if (info.isSymbolicLink()) {
    throw new SeedSpecError("A SeedSpec package root must not be a symbolic link", {
      code: "UNSAFE_PACKAGE_CONTENT"
    });
  }

  if (info.isDirectory()) {
    return resolveDirectoryPackage(absolute);
  }

  if (!info.isFile()) {
    throw new SeedSpecError(`SeedSpec packages may contain only regular files and directories: ${inputPath}`, {
      code: "UNSAFE_PACKAGE_CONTENT"
    });
  }

  if (path.basename(absolute) === "seedspec.yaml") {
    return resolveDirectoryPackage(path.dirname(absolute));
  }

  if (path.extname(absolute).toLowerCase() === ".md") {
    return {
      mode: "single-file",
      root: null,
      specPath: absolute,
      manifestPath: null
    };
  }

  throw new SeedSpecError(
    `Expected a package directory, Markdown spec file, or seedspec.yaml: ${inputPath}`,
    { code: "INVALID_PACKAGE_PATH" }
  );
}

export async function readYamlFile(filePath, label = "YAML file") {
  let source;
  try {
    source = await readFile(filePath, "utf8");
  } catch {
    throw new SeedSpecError(`${label} is not readable: ${filePath}`, {
      code: "FILE_NOT_READABLE"
    });
  }

  try {
    return parseYaml(source);
  } catch (error) {
    throw new SeedSpecError(`${label} is invalid YAML: ${filePath}`, {
      code: "INVALID_YAML",
      details: [error.message]
    });
  }
}

export function resolvePackagePath(root, relativePath) {
  const resolved = path.resolve(root, relativePath);
  const relation = path.relative(root, resolved);

  if (relation.startsWith("..") || path.isAbsolute(relation)) {
    throw new SeedSpecError(`Package reference escapes its root: ${relativePath}`, {
      code: "UNSAFE_PACKAGE_PATH"
    });
  }

  return resolved;
}

export async function pathExists(filePath) {
  try {
    return await stat(filePath);
  } catch {
    return null;
  }
}
