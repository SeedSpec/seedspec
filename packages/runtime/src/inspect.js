import { protocolVersion } from "@seedspec/protocol";
import { contentWarnings, formatContents, scanPackageContents } from "./contents.js";
import { validatePackage, validateSpecSource } from "./validate.js";

function inspectChild(edge) {
  return {
    id: edge.record.manifest.id,
    name: edge.record.manifest.name,
    version: edge.record.manifest.version,
    digest: edge.record.digest,
    ...(edge.declaration.path ? { path: edge.declaration.path } : { inline: true }),
    optional: edge.declaration.optional ?? false,
    capabilities: edge.record.manifest.capabilities ?? {},
    children: edge.record.bundledPackages.map(inspectChild)
  };
}

async function inspectionFromRecord(record) {
  const { manifest } = record;
  const anchoredCriteria = new Set(
    record.provenance.success_anchors.map(({ id }) => id)
  );
  return {
    inspection_version: protocolVersion,
    id: manifest.id,
    name: manifest.name,
    kind: manifest.kind ?? null,
    description: manifest.description ?? null,
    metadata: manifest.metadata ?? null,
    version: manifest.version,
    target_protocol: manifest.target_protocol ?? null,
    protocol: manifest.target_protocol ?? protocolVersion,
    digest: record.digest,
    sources: {
      spec: record.specPath,
      base_manifest: record.manifestPath,
      values: record.provenance.sources
    },
    resolved_manifest: manifest,
    overrides: record.provenance.overrides,
    sections: record.provenance.sections,
    success_anchors: record.provenance.success_anchors,
    unanchored_success_criteria: (manifest.success?.criteria ?? [])
      .filter(({ id }) => !anchoredCriteria.has(id))
      .map(({ id }) => id),
    configuration: manifest.configuration ?? null,
    prerequisites: manifest.prerequisites ?? null,
    preview: manifest.preview ?? null,
    success: manifest.success ?? null,
    tasks: manifest.tasks ?? null,
    capabilities: manifest.capabilities ?? null,
    context_modules: manifest.context_modules ?? [],
    bundled_packages: record.bundledPackages.map(inspectChild),
    extensions: manifest.extensions ?? {},
    contents: await inspectContents(record)
  };
}

async function inspectContents(record) {
  const contents = await scanPackageContents(record);
  return { ...contents, warnings: contentWarnings(contents) };
}

export async function inspectSpecSource(source, { label = "<stdin>" } = {}) {
  return inspectionFromRecord(await validateSpecSource(source, { label }));
}

export async function inspectPackage(input) {
  return inspectionFromRecord(await validatePackage(input));
}

function terminalLabel(value) {
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) =>
    `\\u{${char.codePointAt(0).toString(16)}}`
  );
}

function optionalReferenceLines(modules) {
  if (modules.length === 0) return [];
  return [
    "Optional references (package-relative paths or inspect --json pointers):",
    ...modules.map(({ id, type, description, path, applies_to }, index) => {
      const scope = Object.entries(applies_to ?? {}).map(([key, values]) =>
        `${terminalLabel(key)}=${values.map(terminalLabel).join("|")}`
      ).join(" & ");
      const characters = [...description];
      const shortDescription = characters.length > 160
        ? `${characters.slice(0, 159).join("")}…`
        : description;
      const source = path ?? `/context_modules/${index}/inline`;
      return `  ${terminalLabel(id)} [${terminalLabel(type)}; ${scope || "unrestricted"}] `
        + `${terminalLabel(shortDescription)} → ${terminalLabel(source)}`;
    }),
    "Start with the current request and SPEC. Consider matching references before the relevant step. "
      + "Open only useful Markdown; do not execute it. Follow the current request when a reference conflicts; "
      + "recompute affected outcomes and preserve unaffected intent."
  ];
}

export function formatInspection(inspection, { verbose = false } = {}) {
  const capabilities = inspection.capabilities?.items ?? [];
  const prerequisites = inspection.prerequisites?.items ?? [];
  const derivedFrom = inspection.metadata?.derived_from
    ? (Array.isArray(inspection.metadata.derived_from)
      ? inspection.metadata.derived_from
      : [inspection.metadata.derived_from])
    : [];
  const lines = [
    `${inspection.name} (${inspection.id}@${inspection.version})`,
    `Kind: ${inspection.kind ?? "none"}`,
    `Protocol: ${inspection.protocol}`,
    `Digest: ${inspection.digest}`,
    `SPEC.md: ${inspection.sources.spec}`,
    `Base manifest: ${inspection.sources.base_manifest ?? "none"}`,
    `Overrides: ${inspection.overrides.length}`,
    `Expanded sections: ${inspection.sections.length}`,
    `Configuration variables: ${inspection.configuration?.variables?.length ?? 0}`,
    `Prerequisites: ${prerequisites.length}`,
    `Preview: ${inspection.preview ? "yes" : "none"}`,
    `Success criteria: ${inspection.success?.criteria?.length ?? 0}`,
    `Success anchors: ${inspection.success_anchors.length}`,
    `Unanchored criteria: ${inspection.unanchored_success_criteria.length}`,
    `Tasks: ${inspection.tasks?.items?.length ?? 0}`,
    `Capabilities: ${capabilities.length ? capabilities.map(({ id }) => id).join(", ") : "none"}`,
    `Context modules: ${inspection.context_modules.length}`,
    `Bundled packages: ${inspection.bundled_packages.length}`
  ];
  if (derivedFrom.length > 0) {
    lines.push(
      `Derived from: ${derivedFrom.map(({ id, version }) => `${id}@${version}`).join(", ")}`
    );
  }
  lines.push(...formatContents(inspection.contents, { verbose }));
  lines.push(...optionalReferenceLines(inspection.context_modules));
  return lines.join("\n");
}
