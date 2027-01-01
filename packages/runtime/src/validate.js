import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { acceptedProtocolFamilies, protocolVersion } from "@seedspec/protocol";
import {
  compileVariableSchema,
  validateConfigurationValue
} from "./configuration.js";
import { SeedSpecError } from "./errors.js";
import { loadBuiltInFormats, validateModuleFormats } from "./formats.js";
import { resolvePackageLocation } from "./files.js";
import { computePackageDigest, computeSingleFileDigest } from "./integrity.js";
import {
  assertFile,
  collectSuccessAnchors,
  expandManifestSections,
  flattenManifest,
  inlineRecordManifest,
  loadAuthoredManifest,
  loadAuthoredSpecSource
} from "./manifest.js";
import {
  compileProtocolSchema,
  formatSchemaErrors
} from "./schema.js";

function assertUnique(items, label, id = (item) => item.id) {
  const seen = new Set();
  for (const item of items ?? []) {
    const value = id(item);
    if (seen.has(value)) {
      throw new SeedSpecError(`${label} ID appears more than once: ${value}`, {
        code: "DUPLICATE_ID"
      });
    }
    seen.add(value);
  }
  return seen;
}

function assertReferences(items, known, field, label) {
  for (const item of items ?? []) {
    for (const reference of item[field] ?? []) {
      if (!known.has(reference)) {
        throw new SeedSpecError(`${label} ${item.id} references unknown ${field}: ${reference}`, {
          code: "INVALID_CROSS_REFERENCE"
        });
      }
    }
  }
}

function assertSectionIds(manifest) {
  const sections = [
    ["configuration", manifest.configuration?.sections],
    ["prerequisites", manifest.prerequisites?.sections],
    ["success", manifest.success?.sections],
    ["tasks", manifest.tasks?.sections],
    ["capabilities", manifest.capabilities?.sections]
  ];
  for (const [label, items] of sections) assertUnique(items, `${label} section`);
}

function validateConfigurationVariables(variables) {
  const compiledVariables = new Map();
  for (const variable of variables) {
    const compiled = compileVariableSchema(variable);
    compiledVariables.set(variable.id, { variable, compiled });

    for (const option of variable.options ?? []) {
      const check = validateConfigurationValue(variable, option, compiled, { checkOptions: false });
      if (!check.valid) {
        throw new SeedSpecError(
          `Configuration option for ${variable.id} ${check.reason}`,
          { code: "INVALID_CONFIGURATION_VALUE", details: check.details }
        );
      }
    }

    if (Object.hasOwn(variable, "default")) {
      const check = validateConfigurationValue(variable, variable.default, compiled, {
        checkOptions: true
      });
      if (!check.valid) {
        throw new SeedSpecError(
          `Configuration default for ${variable.id} ${check.reason}`,
          { code: "INVALID_CONFIGURATION_VALUE", details: check.details }
        );
      }
    }

    if (Object.hasOwn(variable, "example")) {
      const check = validateConfigurationValue(variable, variable.example, compiled, {
        checkOptions: false
      });
      if (!check.valid) {
        throw new SeedSpecError(
          `Configuration example for ${variable.id} ${check.reason}`,
          { code: "INVALID_CONFIGURATION_VALUE", details: check.details }
        );
      }
    }
  }
  return compiledVariables;
}

function validatePreview(preview, compiledVariables) {
  if (!preview?.configuration) return;
  for (const [id, value] of Object.entries(preview.configuration)) {
    const entry = compiledVariables.get(id);
    if (!entry) {
      throw new SeedSpecError(`Preview configuration references unknown variable: ${id}`, {
        code: "INVALID_CROSS_REFERENCE"
      });
    }
    const check = validateConfigurationValue(entry.variable, value, entry.compiled, {
      checkOptions: true
    });
    if (!check.valid) {
      throw new SeedSpecError(
        `Preview configuration value for ${id} ${check.reason}`,
        { code: "INVALID_CONFIGURATION_VALUE", details: check.details }
      );
    }
  }
}

function validateSemanticReferences(manifest, anchors) {
  const variables = manifest.configuration?.variables ?? [];
  const prerequisites = manifest.prerequisites?.items ?? [];
  const criteria = manifest.success?.criteria ?? [];
  const tasks = manifest.tasks?.items ?? [];
  const capabilities = manifest.capabilities?.items ?? [];
  const modules = manifest.context_modules ?? [];

  assertUnique(variables, "Configuration variable");
  assertUnique(prerequisites, "Prerequisite");
  const criterionIds = assertUnique(criteria, "Success criterion");
  assertUnique(tasks, "Task");
  const capabilityIds = assertUnique(capabilities, "Capability");
  assertUnique(modules, "Context module");
  assertUnique(manifest.bundled_packages, "Bundled package", (item) => item.id);

  const compiledVariables = validateConfigurationVariables(variables);
  validatePreview(manifest.preview, compiledVariables);

  for (const capability of capabilities) {
    assertUnique(capability.outcomes, `Outcome in capability ${capability.id}`);
  }
  assertReferences(prerequisites, capabilityIds, "capabilities", "Prerequisite");
  assertReferences(tasks, capabilityIds, "capabilities", "Task");
  assertReferences(tasks, criterionIds, "success_criteria", "Task");
  assertReferences(capabilities, criterionIds, "success_criteria", "Capability");
  for (const module of modules) {
    if (typeof module.inline === "string" && !module.inline.trim()) {
      throw new SeedSpecError(`Inline context module ${module.id} must contain non-empty content`, {
        code: "EMPTY_CONTEXT_MODULE"
      });
    }
    for (const capability of module.applies_to?.capabilities ?? []) {
      if (!capabilityIds.has(capability)) {
        throw new SeedSpecError(
          `Context module ${module.id} applies to unknown capability: ${capability}`,
          { code: "INVALID_CROSS_REFERENCE" }
        );
      }
    }
    for (const criterion of module.applies_to?.success_criteria ?? []) {
      if (!criterionIds.has(criterion)) {
        throw new SeedSpecError(
          `Context module ${module.id} applies to unknown success criterion: ${criterion}`,
          { code: "INVALID_CROSS_REFERENCE" }
        );
      }
    }
  }
  for (const anchor of anchors) {
    if (!criterionIds.has(anchor.id)) {
      throw new SeedSpecError(
        `SPEC.md contains an anchor for unknown success criterion: ${anchor.id}`,
        {
          code: "INVALID_SUCCESS_ANCHOR",
          details: [`Line ${anchor.line}, column ${anchor.column}`]
        }
      );
    }
  }
}

// Protocol 0.5 and 0.6 fix the entrypoint file name of three types. From 0.7
// the file name is a hint, except SKILL.md, which Agent Skills requires.
const FIXED_ENTRYPOINTS = {
  "0.5": { skill: "SKILL.md", design: "DESIGN.md", "implementation-profile": "PROFILE.md" },
  "0.6": { skill: "SKILL.md", design: "DESIGN.md", "implementation-profile": "PROFILE.md" },
  "0.7": { skill: "SKILL.md" }
};
const ENTRYPOINT_LABELS = {
  skill: "Skill context module",
  design: "Design context module",
  "implementation-profile": "Implementation profile context module"
};

async function validateLocalReferences(root, manifest, family) {
  for (const module of manifest.context_modules ?? []) {
    if (module.path) {
      if (root === null) {
        throw new SeedSpecError(
          `Single-file SeedSpec cannot reference external context module path: ${module.path}`,
          { code: "INVALID_SINGLE_FILE_REFERENCE" }
        );
      }
      await assertFile(root, module.path, {
        directory: "context-modules",
        label: `Context module ${module.id}`
      });
      if (path.extname(module.path).toLowerCase() !== ".md") {
        throw new SeedSpecError(`Context module entrypoint must be Markdown: ${module.path}`, {
          code: "INVALID_CONTEXT_MODULE_PATH"
        });
      }
      const fixed = FIXED_ENTRYPOINTS[family][module.type];
      if (fixed && path.basename(module.path) !== fixed) {
        throw new SeedSpecError(`${ENTRYPOINT_LABELS[module.type]} must use ${fixed}: ${module.path}`, {
          code: "INVALID_CONTEXT_MODULE_PATH"
        });
      }
    }
    if (module.format?.path) {
      if (root === null) {
        throw new SeedSpecError(
          `Single-file SeedSpec cannot reference external format path: ${module.format.path}`,
          { code: "INVALID_SINGLE_FILE_REFERENCE" }
        );
      }
      await assertFile(root, module.format.path, {
        directory: "formats",
        label: `Format documentation or schema for ${module.id}`
      });
    }
  }
}

function editDistance(left, right) {
  const rows = Array.from({ length: left.length + 1 }, (_, index) => [index]);
  for (let column = 1; column <= right.length; column += 1) rows[0][column] = column;
  for (let row = 1; row <= left.length; row += 1) {
    for (let column = 1; column <= right.length; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      rows[row][column] = Math.min(
        rows[row - 1][column] + 1,
        rows[row][column - 1] + 1,
        rows[row - 1][column - 1] + cost
      );
      if (row > 1 && column > 1 && left[row - 1] === right[column - 2] && left[row - 2] === right[column - 1]) {
        rows[row][column] = Math.min(rows[row][column], rows[row - 2][column - 2] + 1);
      }
    }
  }
  return rows[left.length][right.length];
}

const TYPE_ALIASES = { eval: "evaluation", evals: "evaluation", profile: "implementation-profile", deps: "dependency" };

function closestType(type, builtInTypes) {
  if (TYPE_ALIASES[type]) return TYPE_ALIASES[type];
  let best = null;
  for (const candidate of builtInTypes) {
    const distance = Math.min(
      editDistance(type, candidate),
      editDistance(type.replace(/(?:ies|s)$/u, (end) => (end === "ies" ? "y" : "")), candidate)
    );
    if (distance <= 2 && (best === null || distance < best.distance)) best = { candidate, distance };
  }
  return best?.candidate ?? null;
}

// From 0.7 a module type and an entrypoint file name are the author's hints.
// Validation reports what a consumer should know; it never rejects on them.
async function moduleTypeDiagnostics(manifest, family) {
  if (family !== "0.7") return [];
  const { canonical_names: canonicalNames } = await loadBuiltInFormats(family);
  const builtInTypes = Object.keys(canonicalNames);
  const owners = new Map();
  for (const [type, names] of Object.entries(canonicalNames)) {
    for (const name of names) owners.set(name.toUpperCase(), type);
  }
  const diagnostics = [];
  for (const module of manifest.context_modules ?? []) {
    const known = builtInTypes.includes(module.type);
    if (!known && module.type.includes(".")) {
      diagnostics.push({
        level: "info",
        code: "HOST_MODULE_TYPE",
        module: module.id,
        message: `Context module ${module.id} has host-defined type ${module.type}; a consumer that does not handle it reads it as Markdown`
      });
    } else if (!known) {
      const suggestion = closestType(module.type, builtInTypes);
      diagnostics.push({
        level: "warning",
        code: "UNKNOWN_MODULE_TYPE",
        module: module.id,
        message: `Context module ${module.id} has unknown type ${module.type}; it is read as Markdown`
          + (suggestion ? `. Did you mean ${suggestion}?` : "")
      });
    }
    if (!module.path) continue;
    const owner = owners.get(path.basename(module.path).toUpperCase());
    if (owner && owner !== module.type) {
      diagnostics.push({
        level: "warning",
        code: "MODULE_FILE_NAME_HINT",
        module: module.id,
        message: `Context module ${module.id} is type ${module.type} but its file ${path.basename(module.path)} is the canonical name for type ${owner}; a consumer judges the content, not the name`
      });
    }
  }
  return diagnostics;
}

// linked_files declarations are checked for syntax and local references only.
// Validation never fetches a linked file, its URLs, or a provenance URL.
async function validateLinkedFiles(root, manifest) {
  const linkedFiles = manifest.linked_files ?? [];
  assertUnique(linkedFiles, "Linked file");
  const capabilityIds = new Set((manifest.capabilities?.items ?? []).map(({ id }) => id));
  assertReferences(linkedFiles, capabilityIds, "capabilities", "Linked file");
  for (const linked of linkedFiles) {
    assertUnique(linked.members, `Member of linked file ${linked.id}`, ({ path: member }) => member);
    for (const statement of linked.provenance ?? []) {
      if (!statement.path) continue;
      if (root === null) {
        throw new SeedSpecError(
          `Single-file SeedSpec cannot reference a bundled provenance statement: ${statement.path}`,
          { code: "INVALID_SINGLE_FILE_REFERENCE" }
        );
      }
      await assertFile(root, statement.path, {
        directory: "provenance",
        label: `Provenance statement for linked file ${linked.id}`
      });
      const digest = `sha256:${createHash("sha256")
        .update(await readFile(path.resolve(root, statement.path)))
        .digest("hex")}`;
      if (digest !== statement.digest) {
        throw new SeedSpecError(`Provenance statement digest does not match for linked file ${linked.id}`, {
          code: "LINKED_FILE_DIGEST_MISMATCH",
          details: [`${statement.path}: declared ${statement.digest}; bundled ${digest}`]
        });
      }
    }
  }
}

function targetFamily(manifest) {
  return acceptedProtocolFamilies.includes(manifest.target_protocol)
    ? manifest.target_protocol
    : protocolVersion;
}

function bundledRoot(root, declaration) {
  const canonical = declaration.path.split(path.sep).join("/");
  if (!canonical.startsWith("bundled-packages/") || !canonical.endsWith("/SPEC.md")) {
    throw new SeedSpecError(
      `Bundled package path must be bundled-packages/<package>/SPEC.md: ${declaration.path}`,
      { code: "INVALID_BUNDLED_PACKAGE_PATH" }
    );
  }
  return path.dirname(path.resolve(root, declaration.path));
}

function assertIdentity(record, packages) {
  const existing = packages.get(record.manifest.id);
  if (!existing) {
    packages.set(record.manifest.id, record);
    return;
  }
  if (
    existing.manifest.version !== record.manifest.version
    || existing.digest !== record.digest
  ) {
    throw new SeedSpecError(
      `Bundled packages contain conflicting identities for ${record.manifest.id}`,
      {
        code: "COMPOSITION_IDENTITY_COLLISION",
        details: [
          `${existing.manifest.version} ${existing.digest} at ${existing.root ?? existing.specPath}`,
          `${record.manifest.version} ${record.digest} at ${record.root ?? record.specPath}`
        ]
      }
    );
  }
}

// An intent module's overrides must name a module of a directly bundled package.
function assertOverrideTargets(moduleFormats, bundledPackages) {
  for (const { id, overrides } of moduleFormats) {
    for (const { module: target } of overrides ?? []) {
      const [packageId, moduleId] = target.split("/");
      const bundled = bundledPackages.find(({ declaration }) => declaration.id === packageId);
      const exists = bundled?.record.manifest.context_modules?.some((module) => module.id === moduleId);
      if (!exists) {
        throw new SeedSpecError(`Context module ${id} overrides unknown bundled module: ${target}`, {
          code: "INVALID_CROSS_REFERENCE",
          details: [bundled ? `${packageId} has no context module ${moduleId}` : `no directly bundled package ${packageId}`]
        });
      }
    }
  }
}

// Packages that target 0.5 are checked with the 0.6 manifest schema and these
// restrictions, as 0.6 tooling checked them.
function assertTargetProtocolRules(manifest, label) {
  if (manifest.target_protocol !== "0.5") return;
  const digests = (manifest.context_modules ?? []).filter(({ format }) => format?.digest);
  if (digests.length > 0) {
    throw new SeedSpecError(`Protocol 0.5 has no format.digest: ${label}`, {
      code: "NOT_IN_TARGET_PROTOCOL",
      details: digests.map(({ id }) => `context module ${id} declares format.digest; target_protocol "0.6" adds it`)
    });
  }
  const design = (manifest.context_modules ?? []).filter(({ type }) => type === "design");
  if (design.length > 0) {
    throw new SeedSpecError(`Protocol 0.5 has no design context-module type: ${label}`, {
      code: "NOT_IN_TARGET_PROTOCOL",
      details: design.map(({ id }) => `context module ${id} has type design; target_protocol "0.6" adds it`)
    });
  }
}

async function validateAuthoredTree({ mode, root, specPath, manifestPath, authored }, state) {
  const label = root ?? specPath;
  const family = targetFamily(authored.manifest);
  const validateManifest = await compileProtocolSchema("seedspec.schema.json", family);
  if (!validateManifest(authored.manifest)) {
    throw new SeedSpecError(`Invalid SeedSpec manifest: ${label}`, {
      code: "INVALID_MANIFEST",
      details: formatSchemaErrors(validateManifest.errors)
    });
  }
  if (!authored.body.trim()) {
    throw new SeedSpecError(`SPEC.md must contain specification prose: ${specPath}`, {
      code: "EMPTY_SPEC"
    });
  }
  assertSectionIds(authored.manifest);
  assertTargetProtocolRules(authored.manifest, label);
  const expanded = await expandManifestSections(
    root,
    authored.manifest,
    authored.provenance.sources,
    specPath
  );
  if (!validateManifest(expanded.manifest)) {
    throw new SeedSpecError(`Expanded SeedSpec manifest is invalid: ${label}`, {
      code: "INVALID_EXPANDED_MANIFEST",
      details: formatSchemaErrors(validateManifest.errors)
    });
  }
  const successAnchors = collectSuccessAnchors(authored.body);
  validateSemanticReferences(expanded.manifest, successAnchors);
  await validateLocalReferences(root, expanded.manifest, family);
  await validateLinkedFiles(root, expanded.manifest);
  const moduleFormats = family === "0.5"
    ? []
    : await validateModuleFormats(root, expanded.manifest, label, family);
  const diagnostics = await moduleTypeDiagnostics(expanded.manifest, family);

  const bundledPackages = [];
  for (const declaration of expanded.manifest.bundled_packages ?? []) {
    let child;
    if (declaration.inline !== undefined) {
      child = await validateSpecSourceTree(
        declaration.inline,
        state,
        `inline:${declaration.id}`
      );
    } else {
      if (root === null) {
        throw new SeedSpecError(
          `Single-file SeedSpec cannot reference external bundled package path: ${declaration.path}`,
          { code: "INVALID_SINGLE_FILE_REFERENCE" }
        );
      }
      child = await validatePackageTree(bundledRoot(root, declaration), state);
    }
    const mismatches = [
      child.manifest.id === declaration.id
        ? null
        : `id: declared ${declaration.id}; bundled ${child.manifest.id}`,
      child.manifest.version === declaration.version
        ? null
        : `version: declared ${declaration.version}; bundled ${child.manifest.version}`,
      child.digest === declaration.digest
        ? null
        : `digest: declared ${declaration.digest}; bundled ${child.digest}`
    ].filter(Boolean);
    if (mismatches.length > 0) {
      throw new SeedSpecError(`Bundled package identity does not match ${declaration.id}`, {
        code: "BUNDLED_PACKAGE_IDENTITY_MISMATCH",
        details: mismatches
      });
    }
    bundledPackages.push({ declaration, record: child });
  }

  assertOverrideTargets(moduleFormats, bundledPackages);

  const digest = mode === "directory"
    ? await computePackageDigest(root)
    : computeSingleFileDigest(authored.rawBytes);

  const record = {
    mode,
    root,
    specPath,
    manifestPath,
    manifest: expanded.manifest,
    authoredManifest: authored.manifest,
    definitionPath: specPath,
    definition: authored.body,
    digest,
    ...(mode === "single-file" ? { sourceBytes: authored.rawBytes } : {}),
    provenance: {
      ...authored.provenance,
      sections: expanded.sections,
      success_anchors: successAnchors
    },
    bundledPackages,
    moduleFormats,
    protocolFamily: family,
    diagnostics
  };
  assertIdentity(record, state.packages);
  return record;
}

async function validateSpecSourceTree(source, state, label = "<stdin>") {
  const authored = loadAuthoredSpecSource(source, label);
  return validateAuthoredTree({
    mode: "single-file",
    root: null,
    specPath: label,
    manifestPath: null,
    authored
  }, state);
}

async function validatePackageTree(inputPath, state) {
  const { mode, root, specPath, manifestPath } = await resolvePackageLocation(inputPath);
  const canonicalKey = path.resolve(root ?? specPath);
  if (state.active.has(canonicalKey)) {
    throw new SeedSpecError(`Bundled package cycle reaches ${canonicalKey}`, {
      code: "BUNDLED_PACKAGE_CYCLE"
    });
  }
  state.active.add(canonicalKey);
  try {
    const authored = await loadAuthoredManifest(root, specPath, manifestPath);
    return await validateAuthoredTree({
      mode,
      root,
      specPath,
      manifestPath,
      authored
    }, state);
  } finally {
    state.active.delete(canonicalKey);
  }
}

export async function validateSpecSource(source, { label = "<stdin>" } = {}) {
  return validateSpecSourceTree(source, {
    active: new Set(),
    packages: new Map()
  }, label);
}

export async function validatePackage(input) {
  if (input && typeof input === "object" && "source" in input) {
    return validateSpecSource(input.source, { label: input.label });
  }
  return validatePackageTree(input, {
    active: new Set(),
    packages: new Map()
  });
}

export async function flattenPackage(input, { inline = false } = {}) {
  const record = await validatePackage(input);
  if (!inline) return flattenManifest(record);
  const manifest = await inlineRecordManifest(record, computeSingleFileDigest);
  return flattenManifest({ ...record, manifest });
}

// Diagnostics for a validated package and every package it bundles, root first.
export function collectDiagnostics(record) {
  return [
    ...record.diagnostics.map((diagnostic) => ({ package: record.manifest.id, ...diagnostic })),
    ...record.bundledPackages.flatMap(({ record: child }) => collectDiagnostics(child))
  ];
}

export function formatDiagnostics(diagnostics, rootId) {
  return diagnostics.map(({ level, code, package: packageId, message }) => (
    `${level === "warning" ? "Warning" : "Info"} [${code}]${packageId === rootId ? "" : ` in ${packageId}`}: ${message}`
  ));
}
