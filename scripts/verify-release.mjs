import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(root, relativePath), "utf8"));
}

async function digest(relativePath) {
  const bytes = await readFile(path.join(root, relativePath));
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const release = await readJson("release.json");
const rootPackage = await readJson("package.json");
const protocolPackage = await readJson("packages/protocol/package.json");
const runtimePackage = await readJson("packages/runtime/package.json");
const cliPackage = await readJson("packages/cli/package.json");
const manifest = await readJson("packages/protocol/protocol-release.json");
const bundle = await readJson("packages/protocol/conformance-bundle.json");

const packages = [protocolPackage, runtimePackage, cliPackage];
assert(rootPackage.version === release.release_version,
  `Root version must be ${release.release_version}`);
assert(!rootPackage.version.includes("-"),
  "Root release must not use a prerelease version");
for (const packageJson of packages) {
  assert(packageJson.version === release.release_version,
    `${packageJson.name} version must be ${release.release_version}`);
  assert(!packageJson.version.includes("-"),
    `${packageJson.name} must not use a prerelease version`);
}
assert(
  JSON.stringify(packages.map(({ name }) => name)) === JSON.stringify(release.packages),
  "release.json package inventory does not match the workspace"
);
assert(
  runtimePackage.dependencies["@seedspec/protocol"] === release.release_version,
  "@seedspec/runtime must pin the exact protocol release"
);
assert(
  cliPackage.dependencies["@seedspec/runtime"] === release.release_version,
  "@seedspec/cli must pin the exact runtime release"
);

assert(manifest.release_id === release.release_version,
  "Protocol release identifier does not match release.json");
assert(manifest.protocol_family === release.protocol_family,
  "Protocol family does not match release.json");
assert(manifest.status === release.status,
  "Protocol release status does not match release.json");
assert(manifest.schema_package.version === release.release_version,
  "Protocol schema package version does not match release.json");
assert(manifest.conformance.suite_version === release.conformance_suite_version,
  "Conformance suite version does not match release.json");
assert(bundle.suite_version === release.conformance_suite_version,
  "Conformance bundle version does not match release.json");
assert(bundle.protocol_family === release.protocol_family,
  "Conformance bundle protocol family does not match release.json");
assert(
  release.schema_urls.exact
    === `https://seedspec.dev/releases/${release.release_version}/schemas/`,
  "Exact schema base URL does not match the release version"
);
assert(
  release.schema_urls.family_alias
    === `https://seedspec.dev/schemas/v${release.protocol_family}/`,
  "Schema family alias does not match the protocol family"
);
assert(manifest.implementations.runtime.version === release.release_version,
  "Runtime release binding does not match release.json");
assert(manifest.implementations.cli.version === release.release_version,
  "CLI release binding does not match release.json");

const packageSchemaPrefix = `schemas/v${release.protocol_family}/`;
const repositorySchemaPrefix = `packages/protocol/${packageSchemaPrefix}`;
const exactSchemaPrefix = release.schema_urls.exact;
const schemaNames = (await readdir(path.join(root, repositorySchemaPrefix)))
  .filter((name) => name.endsWith(".json"))
  .sort();
const releasedSchemaNames = manifest.schemas
  .map(({ path: filePath }) => path.basename(filePath))
  .sort();
assert(JSON.stringify(schemaNames) === JSON.stringify(releasedSchemaNames),
  "Protocol schema inventory does not match the release manifest");
const hasLegacyRepositoryPaths = manifest.schemas.every(({ path: filePath }) => (
  filePath.startsWith(repositorySchemaPrefix)
));
const hasPackagePaths = manifest.schemas.every(({ path: filePath }) => (
  filePath.startsWith(packageSchemaPrefix)
));
assert(hasLegacyRepositoryPaths || hasPackagePaths,
  "Released schema paths must use one consistent repository or package-local form");
for (const entry of manifest.schemas) {
  const sourcePath = hasLegacyRepositoryPaths
    ? entry.path
    : `packages/protocol/${entry.path}`;
  assert(await digest(sourcePath) === entry.digest,
    `Released schema digest does not match: ${sourcePath}`);
  const schema = await readJson(sourcePath);
  assert(schema.$id === `${exactSchemaPrefix}${path.basename(entry.path)}`,
    `Schema does not use the exact release URL: ${entry.path}`);
}

const builtInFormats = await readJson(`${repositorySchemaPrefix}module-formats.json`);
for (const entry of builtInFormats.formats) {
  for (const role of ["schema", "data_schema"]) {
    if (!entry[role]) continue;
    assert(await digest(`${repositorySchemaPrefix}${path.basename(entry[role])}`) === entry[`${role}_digest`],
      `Built-in format ${entry.id} records a stale ${role} digest`);
  }
  for (const previous of entry.previous_schemas ?? []) {
    assert(previous.release !== release.release_version
      && previous.release.startsWith(`${release.protocol_family}.`),
    `Built-in format ${entry.id} lists ${previous.release}, which is not an earlier release of this family`);
    assert(previous.schema === `https://seedspec.dev/releases/${previous.release}/schemas/${path.basename(entry.schema)}`,
      `Built-in format ${entry.id} lists a previous schema outside its exact release: ${previous.schema}`);
  }
}

for (const entry of manifest.documents) {
  assert(entry.path.startsWith("documents/"),
    `Released document must be package-local: ${entry.path}`);
  const packagePath = `packages/protocol/${entry.path}`;
  assert(await digest(packagePath) === entry.digest,
    `Released document digest does not match: ${packagePath}`);
  const sourcePath = `docs/${path.basename(entry.path)}`;
  assert(await digest(sourcePath) === entry.digest,
    `Normative source document has drifted from the protocol package: ${sourcePath}`);
}

console.log(
  `SeedSpec ${release.release_version} is internally aligned: `
  + `${schemaNames.length} schemas, ${manifest.documents.length} documents, `
  + `conformance ${release.conformance_suite_version}.`
);
