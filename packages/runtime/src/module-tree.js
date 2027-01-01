import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { SeedSpecError } from "./errors.js";
import { lexicalCompare } from "./integrity.js";

export const MODULE_TYPES = Object.freeze([
  "intent",
  "skill",
  "behavior",
  "evaluation",
  "policy",
  "reference",
  "implementation-profile",
  "design",
  "asset",
  "fixture",
  "connection",
  "environment",
  "dependency"
]);
const HOST_TYPE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/u;
const TYPE_WORDS = new Map([
  ...MODULE_TYPES.flatMap((type) => [[type, type], [`${type}s`, type]]),
  ["policies", "policy"],
  ["profile", "implementation-profile"],
  ["profiles", "implementation-profile"],
  ["dependencies", "dependency"]
]);

export function moduleTypeFromWord(word) {
  const lower = String(word).toLowerCase();
  const type = TYPE_WORDS.get(lower) ?? (lower.includes(".") && HOST_TYPE.test(lower) ? lower : undefined);
  if (!type) {
    throw new SeedSpecError(`Unknown module type: ${word} (types: ${MODULE_TYPES.join(", ")})`, {
      code: "UNKNOWN_MODULE_TYPE"
    });
  }
  return type;
}

function relativeTo(root, target) {
  return path.relative(root, target).split(path.sep).join("/");
}

// Every context module in a package tree, root first, then bundled packages
// depth first. A bundled module's ref is its chain of bundled package ids and
// its module id joined by "/".
export function collectModules(record, { optionalPackages = [] } = {}) {
  const entries = [];
  const visit = (current, chain, disabled) => {
    for (const module of current.manifest.context_modules ?? []) {
      const modulePath = typeof module.path === "string"
        ? (current.root && record.root
          ? relativeTo(record.root, path.join(current.root, ...module.path.split("/")))
          : module.path)
        : null;
      entries.push({
        ref: [...chain.map((link) => link.id), module.id].join("/"),
        module,
        record: current,
        package: chain.length > 0 ? chain.at(-1).id : null,
        chain: chain.map((link) => link.id),
        optional_disabled: disabled,
        path: modulePath
      });
    }
    for (const { declaration, record: child } of current.bundledPackages ?? []) {
      const off = disabled || Boolean(declaration.optional && !optionalPackages.includes(declaration.id));
      visit(child, [...chain, { id: child.manifest.id }], off);
    }
  };
  visit(record, [], false);
  return entries;
}

export function findModule(entries, ref) {
  const exact = entries.find((entry) => entry.ref === ref);
  if (exact) return exact;
  const byId = entries.filter((entry) => entry.module.id === ref);
  if (byId.length === 1 && !ref.includes("/")) return byId[0];
  return null;
}

export async function collectFolderFiles(root, current = root, files = []) {
  const entries = (await readdir(current, { withFileTypes: true }))
    .sort((left, right) => lexicalCompare(left.name, right.name));
  for (const entry of entries) {
    const absolutePath = path.join(current, entry.name);
    const relativePath = relativeTo(root, absolutePath);
    const info = await lstat(absolutePath);
    if (info.isSymbolicLink()) {
      throw new SeedSpecError(`Context modules must not contain symbolic links: ${relativePath}`, {
        code: "UNSAFE_PACKAGE_CONTENT"
      });
    }
    if (info.isDirectory()) await collectFolderFiles(root, absolutePath, files);
    else if (info.isFile()) files.push({ relativePath, content: await readFile(absolutePath), mode: info.mode & 0o777 });
  }
  return files;
}

// The entrypoint text of a module and, when it sits in its own folder, every
// file beside it. An entrypoint directly under context-modules/ has no folder
// of its own, so nothing beside it belongs to it.
export async function loadModuleContent(record, module) {
  if (typeof module.inline === "string") {
    return { text: module.inline, entryName: null, ownFolder: false, companions: [] };
  }
  const contextRoot = path.join(record.root, "context-modules");
  const entry = path.join(record.root, ...module.path.split("/"));
  const moduleRoot = path.dirname(entry);
  const ownFolder = moduleRoot !== contextRoot;
  const text = await readFile(entry, "utf8");
  const entryName = relativeTo(moduleRoot, entry);
  const companions = ownFolder
    ? (await collectFolderFiles(moduleRoot)).filter((file) => file.relativePath !== entryName)
    : [];
  return { text, entryName, ownFolder, companions };
}
