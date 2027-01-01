import { isMap, isScalar, parseDocument } from "yaml";
import { SeedSpecError } from "./errors.js";

// Helpers for tools that edit manifest YAML in place and must keep every
// other byte of the source as written.

export function frontmatterBounds(text, label) {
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

export function parseYaml(source, label) {
  const document = parseDocument(source, { uniqueKeys: true });
  if (document.errors.length > 0) {
    throw new SeedSpecError(`Invalid YAML mapping: ${label}`, {
      code: "INVALID_YAML",
      details: document.errors.map((error) => error.message)
    });
  }
  return document;
}

export function mappingValue(node, key) {
  if (!isMap(node)) return undefined;
  const pair = node.items.find((item) => isScalar(item.key) && item.key.value === key);
  return pair ? pair.value : undefined;
}

export function hasKey(node, key) {
  return isMap(node) && node.items.some((item) => isScalar(item.key) && item.key.value === key);
}
