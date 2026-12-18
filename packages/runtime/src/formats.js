import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { parseDocument } from "yaml";
import { protocolSchemaNames, schemaDirectory } from "@seedspec/protocol";
import { SeedSpecError } from "./errors.js";
import { parseSpecSource } from "./manifest.js";
import { formatSchemaErrors } from "./schema.js";

export const MODULE_FORMAT_REGISTRY = "module-formats.json";
export const DESIGN_TABLE_BEGIN = "<!-- seedspec:design-values:begin -->";
export const DESIGN_TABLE_END = "<!-- seedspec:design-values:end -->";
const PROTOCOL_ONLY_SCHEMAS = new Set(protocolSchemaNames);
const BEHAVIOR_SECTIONS = ["Outcome", "Recovery", "Known failures", "Revisions", "Judge"];
const JUDGE_BLOCK = /^```judge[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/gmu;

let compilationPromise = null;

// Module format schemas are first-party, so they compile once with the registry.
async function formatCompilation() {
  compilationPromise ??= (async () => {
    const registry = JSON.parse(
      await readFile(path.join(schemaDirectory, MODULE_FORMAT_REGISTRY), "utf8")
    );
    const ajv = new Ajv2020({
      allErrors: true,
      strict: true,
      strictRequired: false,
      strictTypes: false
    });
    addFormats(ajv);
    const names = (await readdir(schemaDirectory)).filter((name) => (
      name.endsWith(".schema.json") && !PROTOCOL_ONLY_SCHEMAS.has(name)
    ));
    for (const name of names) {
      ajv.addSchema(JSON.parse(await readFile(path.join(schemaDirectory, name), "utf8")));
    }
    const validateRegistry = ajv.getSchema(registry.$schema);
    if (!validateRegistry(registry)) {
      throw new Error(
        `Module format registry is invalid: ${formatSchemaErrors(validateRegistry.errors).join("; ")}`
      );
    }
    const designTokensSchema = registry.formats.find(({ id }) => id === "seedspec.design")?.data_schema;
    return { ajv, registry, designTokensSchema };
  })();
  return compilationPromise;
}

export async function loadModuleFormatRegistry() {
  return (await formatCompilation()).registry;
}

function schemaErrors(ajv, id, value) {
  const validate = ajv.getSchema(id);
  if (!validate) throw new Error(`Unknown module format schema: ${id}`);
  return validate(value) ? [] : formatSchemaErrors(validate.errors);
}

function behaviorSections(body) {
  const sections = [];
  let current = null;
  for (const line of body.split(/\r?\n/u)) {
    const heading = /^##\s+(.+?)\s*$/u.exec(line);
    if (heading) {
      current = { name: heading[1], lines: [] };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  return sections.map(({ name, lines }) => ({ name, text: lines.join("\n").trim() }));
}

function checkBehavior(ajv, judgeSchema, frontmatter, body, errors, warnings) {
  const sections = behaviorSections(body);
  const names = sections.map(({ name }) => name);
  for (const name of names) {
    if (!BEHAVIOR_SECTIONS.includes(name)) errors.push(`unknown section ## ${name}`);
  }
  for (const name of ["Outcome", "Recovery"]) {
    if (!names.includes(name)) errors.push(`missing ## ${name}`);
  }
  if (new Set(names).size !== names.length) errors.push("duplicate section");
  const blocks = [...body.matchAll(JUDGE_BLOCK)];
  if (blocks.length > 1) errors.push("more than one judge block");
  if (blocks.length === 1) {
    const document = parseDocument(blocks[0][1], { uniqueKeys: true });
    if (document.errors.length > 0) {
      errors.push(`judge block YAML: ${document.errors[0].message}`);
    } else {
      const judge = document.toJS();
      for (const error of schemaErrors(ajv, judgeSchema, judge)) {
        errors.push(`judge ${error}`);
      }
      if (judge?.behavior !== frontmatter.name) {
        errors.push("judge behavior must equal the frontmatter name");
      }
      for (const fact of judge?.facts ?? []) {
        if (/\b(should|expected)\b/iu.test(fact?.feedback ?? "")) {
          errors.push(`judge feedback for ${fact.id} states a target`);
        }
      }
    }
  } else if ((frontmatter.strength ?? "must") === "must") {
    warnings.push("strength must without a judge block: a judge can only derive questions from Outcome");
  }
  const recovery = sections.find(({ name }) => name === "Recovery")?.text ?? "";
  if (recovery && !/\b(only|nothing else)\b/iu.test(recovery)) {
    warnings.push("Recovery does not say to change only what failed");
  }
}

function hexByte(component) {
  return Math.round(Math.max(0, Math.min(1, component)) * 255).toString(16).padStart(2, "0");
}

export function designTokenDisplay(type, value) {
  if (value === undefined) return "?";
  if (type === "color" && value && typeof value === "object" && !Array.isArray(value)) {
    const alpha = value.alpha !== undefined && value.alpha !== 1 ? ` @${value.alpha}` : "";
    if (value.hex) return value.hex.toLowerCase() + alpha;
    if (value.colorSpace === "srgb" && value.components.every((part) => typeof part === "number")) {
      return `#${value.components.map(hexByte).join("")}${alpha}`;
    }
    return `${value.colorSpace}(${value.components.join(" ")})${alpha}`;
  }
  if ((type === "dimension" || type === "duration") && value && typeof value === "object") {
    return `${value.value}${value.unit}`;
  }
  if (Array.isArray(value)) {
    return type === "cubicBezier" ? `cubic-bezier(${value.join(", ")})` : value.join(", ");
  }
  if (value && typeof value === "object") {
    return Object.entries(value).map(([key, part]) => {
      if (part && typeof part === "object") {
        const shown = part.value !== undefined ? `${part.value}${part.unit}` : part.hex ?? JSON.stringify(part);
        return `${key}: ${shown}`;
      }
      return `${key}: ${part}`;
    }).join("; ");
  }
  return String(value);
}

export function flattenDesignTokens(files) {
  const tokens = new Map();
  const errors = [];
  const walk = (node, parts, inheritedType, file) => {
    for (const [key, value] of Object.entries(node)) {
      if (key.startsWith("$") && key !== "$root") continue;
      if (/[{}.]/u.test(key)) errors.push(`${file}: token or group name contains { } or .: ${key}`);
      if (!value || typeof value !== "object") continue;
      const tokenPath = [...parts, key];
      const type = value.$type ?? node.$type ?? inheritedType;
      if ("$value" in value || "$ref" in value) {
        const name = tokenPath.join(".");
        if (tokens.has(name)) errors.push(`duplicate token ${name}`);
        tokens.set(name, {
          name,
          type: type ?? null,
          raw: value.$value,
          description: value.$description ?? ""
        });
      } else {
        walk(value, tokenPath, type, file);
      }
    }
  };
  for (const { file, json } of files) walk(json, [], json.$type, file);
  const resolve = (token, seen) => {
    if (typeof token.raw === "string" && /^\{[^{}]+\}$/u.test(token.raw)) {
      const target = token.raw.slice(1, -1);
      if (seen.has(target)) {
        errors.push(`alias cycle at ${token.name}`);
        return undefined;
      }
      const next = tokens.get(target);
      if (!next) {
        errors.push(`unresolved alias ${token.raw} in ${token.name}`);
        return undefined;
      }
      seen.add(target);
      token.type ??= next.type;
      return resolve(next, seen);
    }
    return token.raw;
  };
  for (const token of tokens.values()) {
    token.value = resolve(token, new Set([token.name]));
    if (!token.type) errors.push(`token without $type: ${token.name}`);
  }
  return { tokens, errors };
}

export function renderDesignTable(tokens) {
  const cell = (text) => String(text).replace(/\|/gu, "\\|");
  return [
    DESIGN_TABLE_BEGIN,
    "| Token | Type | Value | Use |",
    "|---|---|---|---|",
    ...[...tokens.values()].map((token) => (
      `| \`${token.name}\` | ${token.type} | ${cell(designTokenDisplay(token.type, token.value))} | ${cell(token.description)} |`
    )),
    DESIGN_TABLE_END
  ].join("\n");
}

export async function loadDesignTokens(moduleRoot, frontmatter) {
  const { ajv, designTokensSchema } = await formatCompilation();
  const files = [];
  const errors = [];
  for (const relative of frontmatter.tokens ?? []) {
    const absolute = path.resolve(moduleRoot, relative);
    if (!absolute.startsWith(moduleRoot + path.sep)) {
      errors.push(`token file escapes the module root: ${relative}`);
      continue;
    }
    let json;
    try {
      json = JSON.parse(await readFile(absolute, "utf8"));
    } catch (error) {
      errors.push(`token file ${relative}: ${error.code === "ENOENT" ? "missing" : error.message}`);
      continue;
    }
    for (const error of schemaErrors(ajv, designTokensSchema, json)) {
      errors.push(`${relative} ${error}`);
    }
    files.push({ file: relative, json });
  }
  const flat = flattenDesignTokens(files);
  return { tokens: flat.tokens, errors: [...errors, ...flat.errors] };
}

async function checkDesign(moduleRoot, frontmatter, body, errors) {
  if (moduleRoot === null) {
    errors.push("a seedspec.design module needs a directory package: token files sit beside DESIGN.md");
    return;
  }
  const design = await loadDesignTokens(moduleRoot, frontmatter);
  errors.push(...design.errors);
  const begin = body.indexOf(DESIGN_TABLE_BEGIN);
  const end = body.indexOf(DESIGN_TABLE_END);
  if (begin < 0 || end < begin) {
    errors.push("DESIGN.md has no generated values table (run seedspec design-table --write)");
  } else if (design.errors.length === 0
    && body.slice(begin, end + DESIGN_TABLE_END.length).trim() !== renderDesignTable(design.tokens)) {
    errors.push("the values table does not match the token files (run seedspec design-table --write)");
  }
  for (const [component, properties] of Object.entries(frontmatter.usage ?? {})) {
    for (const [property, reference] of Object.entries(properties)) {
      const token = /^\{([^{}]+)\}$/u.exec(reference);
      if (token && !design.tokens.has(token[1])) {
        errors.push(`usage.${component}.${property} references unknown token ${reference}`);
      }
    }
  }
}

// Validates module content against the registered format it declares. Unknown
// format IDs and versions stay readable Markdown and are reported, not rejected.
export async function validateModuleFormats(root, manifest, label) {
  const { ajv, registry } = await formatCompilation();
  const results = [];
  for (const module of manifest.context_modules ?? []) {
    if (!module.format) {
      results.push({ id: module.id, type: module.type, format: null, status: "unformatted", warnings: [] });
      continue;
    }
    const entry = registry.formats.find(({ id }) => id === module.format.id);
    const version = module.format.version ?? entry?.versions[0];
    const key = `${module.format.id}/${version ?? ""}`;
    if (!entry || !entry.versions.includes(version)) {
      results.push({ id: module.id, type: module.type, format: key, status: "unregistered", warnings: [] });
      continue;
    }
    if (!entry.types.includes(module.type)) {
      throw new SeedSpecError(
        `Context module ${module.id} declares ${entry.id}, a format for ${entry.types.join(", ")}`,
        { code: "MODULE_FORMAT_TYPE_MISMATCH" }
      );
    }
    const errors = [];
    const warnings = [];
    const moduleRoot = module.path ? path.dirname(path.resolve(root, module.path)) : null;
    if (entry.entrypoint && module.path && path.basename(module.path) !== entry.entrypoint) {
      errors.push(`entrypoint must be ${entry.entrypoint}`);
    }
    const source = module.path
      ? await readFile(path.resolve(root, module.path), "utf8")
      : module.inline;
    const { frontmatter, body } = parseSpecSource(source, module.path ?? `${label}#${module.id}`);
    if (entry.schema) errors.push(...schemaErrors(ajv, entry.schema, frontmatter));
    if (entry.frontmatter_format) {
      const expected = entry.frontmatter_format.replace("{version}", version);
      if (frontmatter.format !== expected) errors.push(`frontmatter format must be ${expected}`);
    }
    if (entry.name_matches_directory && moduleRoot && frontmatter.name !== path.basename(moduleRoot)) {
      errors.push("frontmatter name must equal the module directory name");
    }
    if (errors.length === 0 && entry.id === "seedspec.behavior") {
      checkBehavior(ajv, entry.body_schema, frontmatter, body, errors, warnings);
    }
    if (errors.length === 0 && entry.id === "seedspec.design") {
      await checkDesign(moduleRoot, frontmatter, body, errors);
    }
    const lenient = entry.invalid_policy === "lenient"
      && typeof frontmatter.description === "string" && frontmatter.description.trim() !== "";
    if (errors.length > 0 && !lenient) {
      throw new SeedSpecError(`Context module ${module.id} does not match ${key}`, {
        code: "MODULE_FORMAT_INVALID",
        details: errors
      });
    }
    results.push({
      id: module.id,
      type: module.type,
      format: key,
      status: errors.length > 0 ? "lenient" : "valid",
      warnings: [...errors, ...warnings]
    });
  }
  return results;
}

// Renders the values table for a seedspec.design DESIGN.md from its token
// files and, with write, replaces the table between the markers in place.
export async function updateDesignTable(designPath, { write = false } = {}) {
  const absolute = path.resolve(designPath);
  const source = await readFile(absolute, "utf8");
  const { frontmatter } = parseSpecSource(source, designPath);
  const design = await loadDesignTokens(path.dirname(absolute), frontmatter);
  if (design.errors.length > 0) {
    throw new SeedSpecError(`Design tokens are invalid: ${designPath}`, {
      code: "MODULE_FORMAT_INVALID",
      details: design.errors
    });
  }
  const table = renderDesignTable(design.tokens);
  const begin = source.indexOf(DESIGN_TABLE_BEGIN);
  const end = source.indexOf(DESIGN_TABLE_END);
  if (!write) return { table, changed: false };
  if (begin < 0 || end < begin) {
    throw new SeedSpecError(`DESIGN.md has no values table markers: ${designPath}`, {
      code: "DESIGN_TABLE_MARKERS_MISSING",
      details: [`Add ${DESIGN_TABLE_BEGIN} and ${DESIGN_TABLE_END} where the table belongs.`]
    });
  }
  const updated = source.slice(0, begin) + table + source.slice(end + DESIGN_TABLE_END.length);
  if (updated !== source) await writeFile(absolute, updated);
  return { table, changed: updated !== source };
}

export function formatModuleFormats(results) {
  return results
    .filter(({ format }) => format !== null)
    .flatMap(({ id, format, status, warnings }) => [
      `Module ${id}: ${format} (${status === "unregistered" ? "unregistered; read as Markdown" : status})`,
      ...warnings.map((warning) => `  warning: ${warning}`)
    ]);
}
