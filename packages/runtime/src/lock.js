import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { protocolRelease, protocolVersion } from "@seedspec/protocol";
import { SeedSpecError } from "./errors.js";
import { pathExists } from "./files.js";
import { validatePackage } from "./validate.js";

// Schemas a package bundles for its own formats. Built-in schemas belong to the
// tool, are pinned by format id and version, and stay out of the lock.
export function formatSchemas(record, prefix = "") {
  return [
    ...(record.moduleFormats ?? []).flatMap(({ id, format, schemas }) => (
      schemas.filter(({ source }) => source === "package").map(({ role, source, name, digest }) => ({
        module: `${prefix}${id}`,
        format,
        role,
        source,
        name,
        digest
      }))
    )),
    ...(record.bundledPackages ?? []).flatMap(({ declaration, record: child }) => (
      formatSchemas(child, `${prefix}${declaration.id}/`)
    ))
  ];
}

function schemaKey({ module, format, role }) {
  return `${module} ${format} ${role}`;
}

export async function createLock(inputPaths) {
  const packages = [];
  for (const inputPath of inputPaths) {
    const record = await validatePackage(inputPath);
    packages.push({
      id: record.manifest.id,
      name: record.manifest.name,
      version: record.manifest.version,
      digest: record.digest,
      source: path.resolve(inputPath),
      format_schemas: formatSchemas(record)
    });
  }
  return {
    lock_version: protocolVersion,
    protocol_release: protocolRelease.release_id,
    generated_at: new Date().toISOString(),
    packages
  };
}

export async function verifyLock(lock) {
  const results = [];
  for (const entry of lock.packages ?? []) {
    const record = await validatePackage(entry.source);
    const mismatches = [
      record.manifest.id === entry.id
        ? null
        : `id: locked ${entry.id}; package ${record.manifest.id}`,
      record.manifest.version === entry.version
        ? null
        : `version: locked ${entry.version}; package ${record.manifest.version}`,
      record.digest === entry.digest
        ? null
        : `digest: locked ${entry.digest}; package ${record.digest}`
    ].filter(Boolean);
    if (entry.format_schemas) {
      const current = new Map(formatSchemas(record).map((schema) => [schemaKey(schema), schema]));
      const locked = new Map(entry.format_schemas.map((schema) => [schemaKey(schema), schema]));
      for (const [key, schema] of locked) {
        const now = current.get(key);
        if (!now) mismatches.push(`format schema ${key}: locked ${schema.digest}; no longer used`);
        else if (now.digest !== schema.digest) {
          mismatches.push(`format schema ${key}: locked ${schema.digest}; now ${now.digest}`);
        }
      }
      for (const key of current.keys()) {
        if (!locked.has(key)) mismatches.push(`format schema ${key}: not in the lock`);
      }
    }
    results.push({
      id: entry.id,
      source: entry.source,
      digest: record.digest,
      status: mismatches.length === 0 ? "pass" : "fail",
      mismatches
    });
  }
  return {
    status: results.every(({ status }) => status === "pass") ? "pass" : "fail",
    results
  };
}

export async function getPackage(source, { digest, output } = {}) {
  if (!digest || !output) {
    throw new SeedSpecError("seedspec get requires --digest and --output", {
      code: "MISSING_OPTION_VALUE"
    });
  }
  const destination = path.resolve(output);
  if (await pathExists(destination)) {
    throw new SeedSpecError(`Get destination already exists: ${destination}`, {
      code: "GET_DESTINATION_EXISTS"
    });
  }
  await mkdir(path.dirname(destination), { recursive: true });
  try {
    await cp(path.resolve(source), destination, { recursive: true });
    const record = await validatePackage(destination);
    if (record.digest !== digest) {
      throw new SeedSpecError(
        `Fetched package digest ${record.digest} does not match ${digest}`,
        { code: "DIGEST_MISMATCH" }
      );
    }
    return {
      id: record.manifest.id,
      version: record.manifest.version,
      digest: record.digest,
      output: destination
    };
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}

export function formatLock(lock) {
  const lines = [`SeedSpec lock ${lock.lock_version}`, `Generated: ${lock.generated_at}`];
  for (const entry of lock.packages) {
    lines.push(`${entry.id}@${entry.version} ${entry.digest}`, `  source: ${entry.source}`);
  }
  return lines.join("\n");
}

export function formatLockVerification(report) {
  const lines = report.results.map((result) => (
    `${result.status === "pass" ? "PASS" : "FAIL"} ${result.id}`
    + (result.mismatches.length ? ` — ${result.mismatches.join("; ")}` : "")
  ));
  lines.push("", `${report.status.toUpperCase()} ${report.results.length} locked package(s)`);
  return lines.join("\n");
}

export async function writeLock(lock, outputPath) {
  const destination = path.resolve(outputPath);
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, `${JSON.stringify(lock, null, 2)}\n`, "utf8");
  return destination;
}
