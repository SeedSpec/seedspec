import { createHash } from "node:crypto";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { parseDocument } from "yaml";
import {
  familySchemaDirectory,
  protocolSchemaNames,
  protocolVersion
} from "@seedspec/protocol";
import { SeedSpecError } from "./errors.js";
import { parseSpecSource } from "./manifest.js";
import { compileConfigurationSchema, formatSchemaErrors } from "./schema.js";
import { closestType } from "./suggest.js";

export const BUILT_IN_FORMATS_FILE = "module-formats.json";
export const DESIGN_TABLE_BEGIN = "<!-- generated:start (do not edit: regenerate from tokens/*.tokens.json) -->";
export const DESIGN_TABLE_END = "<!-- generated:end -->";
const DESIGN_FORMAT = "dev.seedspec.design";
const BEHAVIOR_FORMAT = "dev.seedspec.behavior";
const INTENT_FORMAT = "dev.seedspec.intent";
const PROTOCOL_ONLY_SCHEMAS = new Set(protocolSchemaNames);
const MODULE_FORMAT_LABELS = {
  valid: "built-in, valid",
  lenient: "built-in, lenient",
  "self-declared": "self-declared (unverified)",
  unknown: "unknown; read as Markdown"
};
const BEHAVIOR_SECTIONS = ["Outcome", "Recovery", "Known failures", "Judge"];
const RESERVED_PREFIX = "dev.seedspec.";
const FENCE = /^\s{0,3}(`{3,}|~{3,})/u;

const compilations = new Map();

function sha256(bytes) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

const SCHEMA_ROLES = ["schema", "data_schema"];

// Built-in format schemas ship with the protocol package, one set per accepted
// family. Each set compiles once, and each schema must still match the digest
// its built-in formats file records.
async function formatCompilation(family = protocolVersion) {
  if (!compilations.has(family)) compilations.set(family, (async () => {
    const schemaDirectory = familySchemaDirectory(family);
    const builtIn = JSON.parse(
      await readFile(path.join(schemaDirectory, BUILT_IN_FORMATS_FILE), "utf8")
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
    const digests = new Map();
    for (const name of names) {
      const bytes = await readFile(path.join(schemaDirectory, name));
      const schema = JSON.parse(bytes.toString("utf8"));
      digests.set(schema.$id, sha256(bytes));
      ajv.addSchema(schema);
    }
    const validateBuiltIn = ajv.getSchema(builtIn.$schema);
    if (!validateBuiltIn(builtIn)) {
      throw new Error(
        `Built-in module formats are invalid: ${formatSchemaErrors(validateBuiltIn.errors).join("; ")}`
      );
    }
    for (const entry of builtIn.formats) {
      for (const role of SCHEMA_ROLES) {
        if (entry[role] && digests.get(entry[role]) !== entry[`${role}_digest`]) {
          throw new Error(`Built-in ${role} for ${entry.id} does not match its recorded digest`);
        }
      }
    }
    const designTokensSchema = builtIn.formats.find(({ id }) => id === DESIGN_FORMAT)?.data_schema;
    return { ajv, builtIn, designTokensSchema };
  })());
  return compilations.get(family);
}

export async function loadBuiltInFormats(family = protocolVersion) {
  return (await formatCompilation(family)).builtIn;
}

function schemaErrors(ajv, id, value) {
  const validate = ajv.getSchema(id);
  if (!validate) throw new Error(`Unknown module format schema: ${id}`);
  return validate(value) ? [] : formatSchemaErrors(validate.errors);
}

// Splits a behavior body on level-2 headings outside fenced code blocks.
function behaviorSections(body) {
  const sections = [];
  let fence = null;
  for (const line of body.split(/\r?\n/u)) {
    const marker = FENCE.exec(line);
    if (marker) {
      if (fence === null) fence = marker[1][0];
      else if (marker[1][0] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const heading = /^##\s+(.+?)\s*#*\s*$/u.exec(line);
    if (heading) sections.push(heading[1]);
  }
  return sections;
}

// Protocol 0.6 checks the sections a behavior must have. ## Judge is opaque.
function checkBehavior(body, errors) {
  const names = behaviorSections(body);
  for (const name of names) {
    if (!BEHAVIOR_SECTIONS.includes(name)) errors.push(`unknown section ## ${name}`);
  }
  for (const name of ["Outcome", "Recovery"]) {
    if (!names.includes(name)) errors.push(`missing ## ${name}`);
  }
  if (new Set(names).size !== names.length) errors.push("duplicate section");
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

export async function loadDesignTokens(moduleRoot, frontmatter, family = protocolVersion) {
  const { ajv, designTokensSchema } = await formatCompilation(family);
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

function tableCells(line) {
  return line.trim().replace(/^\|/u, "").replace(/\|$/u, "")
    .split(/(?<!\\)\|/u)
    .map((cell) => cell.trim());
}

// Parses generated tables into rows keyed by mode and token, so padding added
// by Markdown formatters does not matter and modes do not overwrite each other.
function tableRows(region, modes) {
  const rows = new Map();
  let mode = modes.length === 1 ? modes[0] : null;
  for (const line of region.split(/\r?\n/u)) {
    const heading = /^\*\*(.+)\*\*$/u.exec(line.trim());
    if (heading) {
      mode = heading[1];
      continue;
    }
    if (!line.trim().startsWith("|")) continue;
    const cells = tableCells(line);
    const token = cells[0]?.replace(/^`|`$/gu, "");
    if (!token || token === "Token" || /^:?-+:?$/u.test(cells[0])) continue;
    rows.set(`${mode} ${token}`, cells);
  }
  return rows;
}

async function checkDesign(moduleRoot, frontmatter, body, errors, family) {
  if (moduleRoot === null) {
    errors.push("a design module needs a directory package: token files sit beside DESIGN.md");
    return;
  }
  const design = await loadDesignTokens(moduleRoot, frontmatter, family);
  errors.push(...design.errors);
  const begin = body.indexOf(DESIGN_TABLE_BEGIN);
  const end = body.indexOf(DESIGN_TABLE_END);
  if (begin < 0 || end < begin) {
    errors.push("DESIGN.md has no generated values table (run seedspec design-table --write)");
    return;
  }
  if (design.errors.length > 0) return;
  const modes = design.modes.map(({ mode }) => mode);
  const have = tableRows(body.slice(begin + DESIGN_TABLE_BEGIN.length, end), modes);
  const want = tableRows(renderDesignTable(design.modes), modes);
  const differences = [];
  for (const [key, cells] of want) {
    const row = have.get(key);
    if (row === undefined) differences.push(`values table: ${key} has no row`);
    else if (row.join("|") !== cells.join("|")) differences.push(`values table: ${key} differs`);
  }
  for (const key of have.keys()) {
    if (!want.has(key)) differences.push(`values table: ${key} is not a token`);
  }
  if (differences.length === 0 && [...have.keys()].join("\n") !== [...want.keys()].join("\n")) {
    differences.push("values table: rows are out of order");
  }
  if (differences.length > 0) {
    errors.push("the values table does not match the token files (run seedspec design-table --write)");
    errors.push(...differences);
  }
}

// Paths a 0.7 built-in format names, relative to the module root, with the kind
// of entry each must be. Validation reads only local files; it never fetches.
const MODULE_PATHS = {
  "dev.seedspec.asset": (fm) => (fm.assets ?? []).map(({ path: file }, index) => [file, "file", `assets[${index}].path`]),
  "dev.seedspec.fixture": (fm) => (fm.directory === undefined ? [] : [[fm.directory, "directory", "directory"]]),
  "dev.seedspec.connection": (fm) => (
    typeof fm.server === "string" && !fm.server.startsWith("https://") ? [[fm.server, "json", "server"]] : []
  ),
  "dev.seedspec.environment": (fm) => (fm.files ?? []).map(({ path: file }, index) => [file, "file", `files[${index}].path`]),
  "dev.seedspec.dependency": (fm) => (fm.files ?? []).map((file, index) => [file, "file", `files[${index}]`])
};

async function checkModuleMaterial(entry, moduleRoot, frontmatter, manifest, errors) {
  const references = MODULE_PATHS[entry.id]?.(frontmatter) ?? [];
  if (references.length > 0 && moduleRoot === null) {
    errors.push(`${references[0][2]}: an inline module has no module root; use a directory package`);
    return;
  }
  for (const [relative, kind, field] of references) {
    const absolute = path.resolve(moduleRoot, relative);
    if (absolute !== moduleRoot && !absolute.startsWith(moduleRoot + path.sep)) {
      errors.push(`${field}: ${relative} escapes the module root`);
      continue;
    }
    let info;
    try {
      info = await stat(absolute);
    } catch {
      errors.push(`${field}: ${relative} does not exist under the module root`);
      continue;
    }
    if (kind === "directory" ? !info.isDirectory() : !info.isFile()) {
      errors.push(`${field}: ${relative} is not a ${kind === "directory" ? "directory" : "file"}`);
      continue;
    }
    if (kind === "json") {
      try {
        JSON.parse(await readFile(absolute, "utf8"));
      } catch (error) {
        errors.push(`${field}: ${relative} is not JSON (${error.message})`);
      }
    }
  }
  const linked = new Set((manifest.linked_files ?? []).map(({ id }) => id));
  if (entry.id === "dev.seedspec.environment" && frontmatter.image !== undefined && !linked.has(frontmatter.image)) {
    errors.push(`image: ${frontmatter.image} is not an id in the package's linked_files`);
  }
  if (entry.id === "dev.seedspec.dependency") {
    (frontmatter.suggested ?? []).forEach(({ linked_file: id }, index) => {
      if (id !== undefined && !linked.has(id)) {
        errors.push(`suggested[${index}].linked_file: ${id} is not an id in the package's linked_files`);
      }
    });
  }
}

// A declaration names a built-in format by its own id and one of its versions,
// or by an upstream alias, which resolves to the newest version of the profile.
function findBuiltInFormat(builtIn, format, family) {
  let known = null;
  for (const entry of builtIn.formats) {
    if (entry.id === format.id) {
      const version = format.version ?? entry.versions[0];
      if (entry.versions.includes(version)) return { entry, version, alias: false };
      known = entry;
      break;
    }
    const alias = (entry.aliases ?? []).find(({ id, version }) => (
      id === format.id && (format.version ?? version) === version
    ));
    if (alias) return { entry, version: entry.versions[0], alias: true };
  }
  if (format.id.startsWith(RESERVED_PREFIX)) {
    throw new SeedSpecError(`Unknown SeedSpec format ${format.id}/${format.version ?? ""}`, {
      code: "UNKNOWN_SEEDSPEC_FORMAT",
      details: [
        `format ids starting with ${RESERVED_PREFIX} are reserved for the built-in formats`,
        ...(known ? [`target_protocol "${family}" has ${known.id} version ${known.versions.join(", ")}`] : [])
      ]
    });
  }
  return null;
}

function usedSchemas(entry) {
  return SCHEMA_ROLES.filter((role) => entry[role]).map((role) => ({
    role,
    source: "built-in",
    name: entry[role].slice(entry[role].lastIndexOf("/") + 1),
    digest: entry[`${role}_digest`]
  }));
}

async function readBundledSchema(root, module) {
  if (!module.format.path?.endsWith(".json")) return null;
  const bytes = await readFile(path.resolve(root, module.format.path));
  let schema;
  try {
    schema = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    throw new SeedSpecError(`Format schema for ${module.id} is not JSON: ${module.format.path}`, {
      code: "INVALID_FORMAT_SCHEMA",
      details: [error.message]
    });
  }
  return { path: module.format.path, digest: sha256(bytes), schema };
}

function digestError(module, message) {
  return new SeedSpecError(`Format digest does not match for context module ${module.id}`, {
    code: "FORMAT_DIGEST_MISMATCH",
    details: [message]
  });
}

async function readModuleSource(root, module, label) {
  const source = module.path
    ? await readFile(path.resolve(root, module.path), "utf8")
    : module.inline;
  return parseSpecSource(source, module.path ?? `${label}#${module.id}`);
}

// A bundled schema for an unknown format proves only that the module matches
// it, not that the format's owner wrote it.
async function validateSelfDeclared(root, module, key, bundled, label) {
  if (module.format.digest && module.format.digest !== bundled.digest) {
    throw digestError(module, `format.digest ${module.format.digest}; ${bundled.path} ${bundled.digest}`);
  }
  let validate;
  try {
    validate = compileConfigurationSchema(bundled.schema);
  } catch (error) {
    throw new SeedSpecError(`Format schema for ${module.id} does not compile: ${bundled.path}`, {
      code: "INVALID_FORMAT_SCHEMA",
      details: [error.message]
    });
  }
  const { frontmatter } = await readModuleSource(root, module, label);
  if (!validate(frontmatter)) {
    throw new SeedSpecError(`Context module ${module.id} does not match ${key}`, {
      code: "MODULE_FORMAT_INVALID",
      details: formatSchemaErrors(validate.errors)
    });
  }
  return {
    id: module.id,
    type: module.type,
    format: key,
    status: "self-declared",
    schemas: [{ role: "schema", source: "package", name: bundled.path, digest: bundled.digest }],
    warnings: []
  };
}

// Only an intent module that declares the built-in intent format can override
// a bundled module. An overrides key anywhere else would not apply, so it is an
// error rather than a list the author believes is honoured.
async function assertOverridesInIntentFormat(root, module, result, label, builtIn) {
  const declaresIntent = result.format?.startsWith(`${INTENT_FORMAT}/`)
    && (result.status === "valid" || result.status === "lenient");
  if (declaresIntent) return;
  let frontmatter;
  try {
    ({ frontmatter } = await readModuleSource(root, module, label));
  } catch {
    return;
  }
  if (!frontmatter || typeof frontmatter !== "object" || !Object.hasOwn(frontmatter, "overrides")) return;
  const version = builtIn.formats.find(({ id }) => id === INTENT_FORMAT).versions[0];
  const manifestFormat = `format: { id: ${INTENT_FORMAT}, version: "${version}" }`;
  const frontmatterFormat = `format: ${INTENT_FORMAT}/${version}`;
  const cause = module.type !== "intent"
    ? `${module.id} is type ${module.type}`
    : result.format
      ? `${module.id} declares ${result.format}, not ${INTENT_FORMAT}`
      : `${module.id} declares no format`;
  const fix = module.type !== "intent"
    ? `move the overrides to an intent module with ${manifestFormat} in its context_modules entry and ${frontmatterFormat} in its frontmatter`
    : `add ${manifestFormat} to its context_modules entry and ${frontmatterFormat} to its frontmatter`;
  throw new SeedSpecError(
    `Context module ${module.id} lists overrides that would not apply: only an intent module that declares ${INTENT_FORMAT} can override a bundled module`,
    { code: "OVERRIDES_WITHOUT_INTENT_FORMAT", details: [cause, fix] }
  );
}

// Validates module content against the format it declares. Built-in formats
// always use the built-in schema. Unknown formats with a bundled schema are
// self-declared; without one they stay readable Markdown and are not checked.
export async function validateModuleFormats(root, manifest, label, family = protocolVersion) {
  const { ajv, builtIn } = await formatCompilation(family);
  const results = [];
  for (const module of manifest.context_modules ?? []) {
    if (!module.format) {
      results.push({
        id: module.id,
        type: module.type,
        format: null,
        status: "unformatted",
        schemas: [],
        warnings: []
      });
      continue;
    }
    const match = findBuiltInFormat(builtIn, module.format, family);
    const entry = match?.entry;
    const version = match?.version ?? module.format.version;
    const key = `${module.format.id}/${module.format.version ?? version ?? ""}`;
    const bundled = root === null ? null : await readBundledSchema(root, module);
    if (!entry) {
      if (bundled) {
        results.push(await validateSelfDeclared(root, module, key, bundled, label));
        continue;
      }
      if (module.format.digest) {
        throw digestError(module, "format.digest needs a schema at format.path");
      }
      results.push({
        id: module.id,
        type: module.type,
        format: key,
        status: "unknown",
        schemas: [],
        warnings: []
      });
      continue;
    }
    if (!entry.types.includes(module.type)) {
      const suggestion = closestType(module.type, entry.types);
      throw new SeedSpecError(
        `Context module ${module.id} declares ${entry.id}, a format for ${entry.types.join(", ")}`
          + (entry.types.includes(suggestion) ? `, but has type ${module.type}. Did you mean ${suggestion}?` : ""),
        { code: "MODULE_FORMAT_TYPE_MISMATCH" }
      );
    }
    const knownDigests = [entry.schema_digest, ...(entry.previous_schemas ?? []).map(({ digest }) => digest)];
    if (bundled && !knownDigests.includes(bundled.digest)) {
      throw new SeedSpecError(
        `Context module ${module.id} bundles a schema for built-in format ${key} that differs from the built-in schema`,
        {
          code: "FORMAT_SCHEMA_MISMATCH",
          details: [`${bundled.path} ${bundled.digest}; built-in ${entry.schema_digest ?? "none"}`]
        }
      );
    }
    if (module.format.digest) {
      throw digestError(module, `format.digest pins a bring-your-own schema; built-in ${entry.id} is pinned by id and version`);
    }
    const errors = [];
    const warnings = match.alias
      ? [`declares upstream ${key}; declare ${entry.id}/${version}, the SeedSpec profile it is validated against`]
      : [];
    const moduleRoot = module.path ? path.dirname(path.resolve(root, module.path)) : null;
    if (entry.entrypoint && module.path && path.basename(module.path) !== entry.entrypoint) {
      errors.push(`entrypoint must be ${entry.entrypoint}`);
    }
    const { frontmatter, body } = await readModuleSource(root, module, label);
    if (entry.schema) errors.push(...schemaErrors(ajv, entry.schema, frontmatter));
    if (entry.format_key && frontmatter.format !== key) {
      errors.push(`frontmatter format must be ${key}`);
    }
    if (entry.name_matches_directory && moduleRoot && frontmatter.name !== path.basename(moduleRoot)) {
      errors.push("frontmatter name must equal the module directory name");
    }
    if (errors.length === 0 && entry.id === BEHAVIOR_FORMAT) {
      checkBehavior(body, errors);
    }
    if (errors.length === 0 && entry.id === DESIGN_FORMAT) {
      await checkDesign(moduleRoot, frontmatter, body, errors, family);
    }
    if (errors.length === 0) {
      await checkModuleMaterial(entry, moduleRoot, frontmatter, manifest, errors);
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
      schemas: usedSchemas(entry),
      warnings: [...errors, ...warnings],
      ...(frontmatter.overrides ? { overrides: frontmatter.overrides } : {})
    });
  }
  const modules = manifest.context_modules ?? [];
  for (const [index, result] of results.entries()) {
    await assertOverridesInIntentFormat(root, modules[index], result, label, builtIn);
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
      `Module ${id}: ${format} — ${MODULE_FORMAT_LABELS[status]}`,
      ...warnings.map((warning) => `  warning: ${warning}`)
    ]);
}
