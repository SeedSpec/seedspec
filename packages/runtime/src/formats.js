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
export const DESIGN_TABLE_BEGIN = "<!-- generated:start (do not edit: regenerate from tokens/*.tokens.json) -->";
export const DESIGN_TABLE_END = "<!-- generated:end -->";
const DESIGN_FORMAT = "org.w3c.design-tokens";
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
    const designTokensSchema = registry.formats.find(({ id }) => id === DESIGN_FORMAT)?.data_schema;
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
      const factIds = new Set((judge?.facts ?? []).map((fact) => fact?.id));
      for (const key of ["applicability", "guard"]) {
        for (const id of frontmatter[key] ?? []) {
          if (!factIds.has(id)) errors.push(`${key} names ${id}, which is not a judge fact`);
        }
      }
      if (frontmatter.strength === "may") {
        warnings.push("strength may is never judged, so the judge block is unused");
      }
      for (const fact of judge?.facts ?? []) {
        if (/\b(should|expected)\b/iu.test(fact?.feedback ?? "")) {
          errors.push(`judge feedback for ${fact.id} states a target`);
        }
      }
    }
  } else if (frontmatter.applicability?.length || frontmatter.guard?.length) {
    errors.push("applicability and guard name judge facts, so they need a judge block");
  } else if ((frontmatter.strength ?? "must") === "must") {
    warnings.push("strength must without a judge block: a judge can only derive questions from Outcome");
  }
  const recovery = sections.find(({ name }) => name === "Recovery")?.text ?? "";
  if (recovery && !/\b(only|nothing else)\b/iu.test(recovery)) {
    warnings.push("Recovery does not say to change only what failed");
  }
}

const ALIAS = /^\{([^{}]+)\}$/u;
const FONT_WEIGHTS = {
  thin: 100, hairline: 100, "extra-light": 200, "ultra-light": 200, light: 300, normal: 400,
  regular: 400, book: 400, medium: 500, "semi-bold": 600, "demi-bold": 600, bold: 700,
  "extra-bold": 800, "ultra-bold": 800, black: 900, heavy: 900, "extra-black": 950,
  "ultra-black": 950
};
const PART_EDGE = /^[a-z0-9-]+(?:\[\d+\])?\.(?:top|bottom|left|right|center-x|center-y)$/u;
const STATE = /^[a-z0-9-]+\/[a-z0-9-]+$/u;

function plain(value) {
  if (value instanceof Map) {
    return Object.fromEntries([...value].map(([key, part]) => [String(key), plain(part)]));
  }
  return Array.isArray(value) ? value.map(plain) : value;
}

// Half-to-even rounding and %g formatting keep generated tables byte-stable
// across implementations of the same rules.
function roundHalfEven(value) {
  const floor = Math.floor(value);
  const difference = value - floor;
  if (Math.abs(difference - 0.5) < 1e-9) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(value);
}

function general(value) {
  if (value === 0) return "0";
  const exponent = Math.floor(Math.log10(Math.abs(value)));
  if (exponent < -4 || exponent >= 6) {
    const [mantissa, power] = value.toExponential(5).split("e");
    const trimmed = mantissa.includes(".") ? mantissa.replace(/\.?0+$/u, "") : mantissa;
    const sign = power.startsWith("-") ? "-" : "+";
    return `${trimmed}e${sign}${power.replace(/^[+-]/u, "").padStart(2, "0")}`;
  }
  return String(Number(value.toPrecision(6)));
}

function pythonJson(value) {
  if (Array.isArray(value)) return `[${value.map(pythonJson).join(", ")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).map(([key, part]) => `${JSON.stringify(key)}: ${pythonJson(part)}`).join(", ")}}`;
  }
  return JSON.stringify(value);
}

function hexRgb(hex) {
  const digits = hex.replace(/^#/u, "");
  const channels = [0, 2, 4].map((index) => Number.parseInt(digits.slice(index, index + 2), 16));
  return [...channels, digits.length === 8 ? Number.parseInt(digits.slice(6, 8), 16) / 255 : 1];
}

function rgb(color) {
  if (typeof color === "string") return hexRgb(color);
  const space = color.colorSpace ?? "srgb";
  if (color.hex && space !== "srgb") return [...hexRgb(color.hex).slice(0, 3), color.alpha ?? 1];
  if (space === "srgb") {
    return [...color.components.map((part) => roundHalfEven(part * 255)), color.alpha ?? 1];
  }
  if (color.hex) return [...hexRgb(color.hex).slice(0, 3), color.alpha ?? 1];
  throw new Error(`colour space not supported: ${color.colorSpace}`);
}

function hexString(channels) {
  const [red, green, blue, alpha = 1] = channels;
  if (alpha >= 1) {
    return `#${[red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
  }
  return `rgba(${red},${green},${blue},${String(Math.round(alpha * 1000) / 1000)})`;
}

function fontWeight(value) {
  return typeof value === "number" ? value : FONT_WEIGHTS[value];
}

export function designTokenDisplay(type, value) {
  const dimension = (part) => designTokenDisplay("dimension", part);
  switch (type) {
    case "color":
      return hexString(rgb(value));
    case "dimension":
    case "duration":
      return `${general(value.value)}${value.unit}`;
    case "fontFamily":
      return Array.isArray(value) ? value.join(", ") : value;
    case "fontWeight":
      return String(fontWeight(value));
    case "number":
      return general(value);
    case "strokeStyle":
      return typeof value === "string"
        ? value
        : `dash ${value.dashArray.map(dimension).join(" ")}, ${value.lineCap} caps`;
    case "typography": {
      const family = Array.isArray(value.fontFamily) ? value.fontFamily[0] : value.fontFamily;
      const lineHeight = typeof value.lineHeight === "number"
        ? String(value.lineHeight)
        : dimension(value.lineHeight);
      return `${family} ${designTokenDisplay("fontWeight", value.fontWeight)} ${dimension(value.fontSize)} / ${lineHeight}`;
    }
    case "border":
      return `${dimension(value.width)} ${typeof value.style === "string" ? value.style : "dashed"} ${designTokenDisplay("color", value.color)}`;
    case "shadow":
      return (Array.isArray(value) ? value : [value]).map((shadow) => [
        dimension(shadow.offsetX),
        dimension(shadow.offsetY),
        dimension(shadow.blur),
        dimension(shadow.spread),
        designTokenDisplay("color", shadow.color)
      ].join(" ")).join("; ");
    default:
      return pythonJson(value);
  }
}

function bindingErrors(token) {
  const bindings = token.extensions?.["dev.seedspec.binding"];
  if (bindings === undefined) return [];
  if (!Array.isArray(bindings)) return [`${token.name}: dev.seedspec.binding must be a list`];
  const errors = [];
  for (const binding of bindings) {
    const kinds = ["part", "plot", "distance"].filter((key) => binding && key in binding);
    if (kinds.length !== 1) {
      errors.push(`${token.name}: a binding needs exactly one of part, plot, or distance`);
      continue;
    }
    if (kinds[0] === "part" && typeof binding.css !== "string") {
      errors.push(`${token.name}: part binding without css`);
    }
    if (kinds[0] === "distance") {
      if (!PART_EDGE.test(binding.distance?.from ?? "") || !PART_EDGE.test(binding.distance?.to ?? "")) {
        errors.push(`${token.name}: distance binding needs from/to as part.edge`);
      }
      if (token.type !== "dimension") errors.push(`${token.name}: distance binding needs a dimension token`);
    }
    if (binding.index !== undefined && !(Number.isInteger(binding.index) && binding.index >= 0)) {
      errors.push(`${token.name}: binding index must be a non-negative integer`);
    }
    for (const state of binding.states ?? []) {
      if (!STATE.test(state)) errors.push(`${token.name}: state must be component/state: ${state}`);
    }
  }
  return errors;
}

function bindingTargets(token) {
  return (token.extensions?.["dev.seedspec.binding"] ?? []).map((binding) => {
    const states = binding.states?.length ? ` (${binding.states.join(", ")})` : "";
    const index = binding.index !== undefined && binding.index !== null ? binding.index : null;
    if ("part" in binding) {
      return `\`${binding.part}\`${index === null ? "" : `[${index}]`} ${binding.css}${states}`;
    }
    if ("distance" in binding) {
      return `distance: \`${binding.distance.from}\` to \`${binding.distance.to}\`${states}`;
    }
    return `plot: ${binding.plot}${index === null ? "" : ` ${index}`}`;
  }).join("<br>");
}

// Walks one DTCG file in document order. Groups pass $type to their tokens.
export function flattenDesignTokens(tree) {
  const tokens = new Map();
  const errors = [];
  const walk = (node, parts, inheritedType) => {
    for (const [key, value] of node) {
      if (key.startsWith("$") || !(value instanceof Map)) continue;
      if (/[{}.]/u.test(key)) errors.push(`token or group name contains { } or .: ${key}`);
      const tokenPath = [...parts, key];
      const type = value.get("$type") ?? inheritedType;
      if (value.has("$value")) {
        tokens.set(tokenPath.join("."), {
          name: tokenPath.join("."),
          type: type ?? null,
          raw: plain(value.get("$value")),
          extensions: plain(value.get("$extensions")) ?? {}
        });
      } else {
        walk(value, tokenPath, type);
      }
    }
  };
  walk(tree, [], tree.get("$type"));
  for (const token of tokens.values()) {
    const alias = typeof token.raw === "string" ? ALIAS.exec(token.raw) : null;
    if (token.type === null && alias && tokens.has(alias[1])) token.type = tokens.get(alias[1]).type;
  }
  const resolve = (value, seen) => {
    if (typeof value === "string") {
      const alias = ALIAS.exec(value);
      if (!alias) return value;
      if (seen.includes(alias[1]) || !tokens.has(alias[1])) throw new Error(`unresolvable alias ${value}`);
      return resolve(tokens.get(alias[1]).raw, [...seen, alias[1]]);
    }
    if (Array.isArray(value)) return value.map((part) => resolve(part, seen));
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, resolve(part, seen)]));
    }
    return value;
  };
  for (const token of tokens.values()) {
    if (!token.type) errors.push(`${token.name}: missing $type`);
    try {
      token.value = resolve(token.raw, [token.name]);
    } catch (error) {
      errors.push(`${token.name}: ${error.message}`);
      continue;
    }
    if (token.type === "color") {
      const value = token.value;
      if (!value || typeof value !== "object" || !value.colorSpace || !Array.isArray(value.components)) {
        errors.push(`${token.name}: colour must be an object with colorSpace and components`);
      } else if (value.colorSpace === "srgb" && value.hex) {
        const fromComponents = rgb({ colorSpace: "srgb", components: value.components });
        const fromHex = hexRgb(value.hex);
        if ([0, 1, 2].some((index) => Math.abs(fromComponents[index] - fromHex[index]) > 1)) {
          errors.push(`${token.name}: hex and components disagree`);
        }
      }
    }
    if ((token.type === "dimension" || token.type === "duration")
      && (!token.value || typeof token.value !== "object")) {
      errors.push(`${token.name}: ${token.type} must be {value, unit}`);
    }
    errors.push(...bindingErrors(token));
  }
  return { tokens, errors };
}

export function renderDesignTable(modes) {
  const table = (tokens) => [
    "| Token | Type | Value | Alias of | Applies to |",
    "|---|---|---|---|---|",
    ...[...tokens.values()].map((token) => {
      const alias = typeof token.raw === "string" ? ALIAS.exec(token.raw) : null;
      const value = designTokenDisplay(token.type, token.value).replace(/\|/gu, "\\|");
      return `| \`${token.name}\` | ${token.type} | ${value} | ${alias ? `\`${alias[1]}\`` : ""} | ${bindingTargets(token)} |`;
    })
  ].join("\n");
  const body = modes.length === 1
    ? table(modes[0].tokens)
    : modes.map(({ mode, tokens }) => `**${mode}**\n\n${table(tokens)}`).join("\n\n");
  return `${DESIGN_TABLE_BEGIN}\n${body}\n${DESIGN_TABLE_END}`;
}

export async function loadDesignTokens(moduleRoot, frontmatter) {
  const { ajv, designTokensSchema } = await formatCompilation();
  const modes = [];
  const errors = [];
  for (const mode of frontmatter.modes ?? []) {
    const relative = `${frontmatter.source}${mode}.tokens.json`;
    const absolute = path.resolve(moduleRoot, relative);
    if (!absolute.startsWith(moduleRoot + path.sep)) {
      errors.push(`token file escapes the module root: ${relative}`);
      continue;
    }
    let text;
    try {
      text = await readFile(absolute, "utf8");
    } catch (error) {
      errors.push(`token file ${relative}: ${error.code === "ENOENT" ? "missing" : error.message}`);
      continue;
    }
    let json;
    try {
      json = JSON.parse(text);
    } catch (error) {
      errors.push(`token file ${relative}: ${error.message}`);
      continue;
    }
    for (const error of schemaErrors(ajv, designTokensSchema, json)) errors.push(`${relative} ${error}`);
    const flat = flattenDesignTokens(parseDocument(text).toJS({ mapAsMap: true }));
    errors.push(...flat.errors.map((error) => `${relative}: ${error}`));
    modes.push({ mode, file: relative, tokens: flat.tokens });
  }
  return { modes, errors };
}

function tableRows(region) {
  return new Map(region.split(/\r?\n/u)
    .filter((line) => line.startsWith("| `"))
    .map((line) => {
      const cells = line.split("|");
      return [cells[1].trim().replace(/^`|`$/gu, ""), cells[3].trim()];
    }));
}

async function checkDesign(moduleRoot, frontmatter, body, errors) {
  if (moduleRoot === null) {
    errors.push("a design module needs a directory package: token files sit beside DESIGN.md");
    return;
  }
  const design = await loadDesignTokens(moduleRoot, frontmatter);
  errors.push(...design.errors);
  const begin = body.indexOf(DESIGN_TABLE_BEGIN);
  const end = body.indexOf(DESIGN_TABLE_END);
  if (begin < 0 || end < begin) {
    errors.push("DESIGN.md has no generated values table (run seedspec design-table --write)");
    return;
  }
  if (design.errors.length > 0) return;
  const have = body.slice(begin + DESIGN_TABLE_BEGIN.length, end).trim();
  const expected = renderDesignTable(design.modes);
  const want = expected.slice(DESIGN_TABLE_BEGIN.length, -DESIGN_TABLE_END.length).trim();
  if (have === want) return;
  errors.push("the values table does not match the token files (run seedspec design-table --write)");
  const rows = tableRows(have);
  for (const { tokens } of design.modes) {
    for (const token of tokens.values()) {
      const row = rows.get(token.name);
      if (row === undefined) errors.push(`values table: ${token.name} has no row`);
      else if (row !== designTokenDisplay(token.type, token.value).replace(/\|/gu, "\\|")) {
        errors.push(`values table: ${token.name} value differs`);
      }
    }
  }
  const known = new Set(design.modes.flatMap(({ tokens }) => [...tokens.keys()]));
  for (const name of rows.keys()) {
    if (!known.has(name)) errors.push(`values table: ${name} is not a token`);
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
    if (errors.length === 0 && entry.id === DESIGN_FORMAT) {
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

// Renders the values table for a design DESIGN.md from its token
// files and, with write, replaces the table between the markers in place.
export async function updateDesignTable(designPath, { write = false } = {}) {
  const absolute = path.resolve(designPath);
  const source = await readFile(absolute, "utf8");
  const { frontmatter } = parseSpecSource(source, designPath);
  const design = await loadDesignTokens(path.dirname(absolute), frontmatter);
  if (design.modes.length === 0) design.errors.push("frontmatter lists no modes");
  if (design.errors.length > 0) {
    throw new SeedSpecError(`Design tokens are invalid: ${designPath}`, {
      code: "MODULE_FORMAT_INVALID",
      details: design.errors
    });
  }
  const table = renderDesignTable(design.modes);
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
