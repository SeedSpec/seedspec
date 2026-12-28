import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

const usage = "Usage: node scripts/collect-release-assets.mjs "
  + "--source <release checkout> --tag v<release> --out <empty directory>";

const { values } = parseArgs({
  options: {
    source: { type: "string" },
    tag: { type: "string" },
    out: { type: "string" }
  },
  strict: true
});

function fail(message) {
  throw new Error(message);
}

if (!values.source || !values.tag || !values.out) fail(usage);

const sourceRoot = path.resolve(values.source);
const outputRoot = path.resolve(values.out);

function sha256(bytes) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

async function readRegularFile(relativePath) {
  const absolutePath = path.join(sourceRoot, relativePath);
  const info = await lstat(absolutePath);
  if (!info.isFile()) fail(`${relativePath} must be a regular file`);
  return readFile(absolutePath);
}

async function readServedJson(relativePath) {
  const bytes = await readRegularFile(relativePath);
  const value = JSON.parse(bytes.toString("utf8"));
  const served = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
  if (!bytes.equals(served)) {
    fail(`${relativePath} is not in the two-space JSON form the website serves`);
  }
  return { bytes, value };
}

const release = await readServedJson("release.json");
const manifest = await readServedJson("packages/protocol/protocol-release.json");
const releaseVersion = release.value.release_version;
const family = release.value.protocol_family;

if (values.tag !== `v${releaseVersion}`) {
  fail(`Tag ${values.tag} does not name release.json release ${releaseVersion}`);
}
if (manifest.value.release_id !== releaseVersion) {
  fail(`protocol-release.json names release ${manifest.value.release_id}, not ${releaseVersion}`);
}
if (manifest.value.protocol_family !== family) {
  fail(`protocol-release.json names family ${manifest.value.protocol_family}, not ${family}`);
}

const packageSchemaDirectory = `schemas/v${family}`;
const repositorySchemaDirectory = `packages/protocol/${packageSchemaDirectory}`;
const manifestSchemas = new Map();
for (const entry of manifest.value.schemas ?? []) {
  const directory = path.posix.dirname(entry.path);
  if (directory !== packageSchemaDirectory && directory !== repositorySchemaDirectory) {
    fail(`Manifest schema is outside ${packageSchemaDirectory}: ${entry.path}`);
  }
  const name = path.posix.basename(entry.path);
  if (manifestSchemas.has(name)) fail(`Manifest lists ${name} twice`);
  if (!/^sha256:[0-9a-f]{64}$/u.test(entry.digest)) {
    fail(`Manifest digest for ${name} is not a sha256 digest`);
  }
  manifestSchemas.set(name, entry.digest);
}
if (manifestSchemas.size === 0) fail("protocol-release.json lists no schemas");

const committedSchemas = (await readdir(path.join(sourceRoot, repositorySchemaDirectory)))
  .sort();
const listedSchemas = [...manifestSchemas.keys()].sort();
if (JSON.stringify(committedSchemas) !== JSON.stringify(listedSchemas)) {
  fail(`${repositorySchemaDirectory} does not hold exactly the schemas protocol-release.json lists`);
}

const assets = [];
for (const name of listedSchemas) {
  const bytes = await readRegularFile(`${repositorySchemaDirectory}/${name}`);
  if (sha256(bytes) !== manifestSchemas.get(name)) {
    fail(`${name} does not match its protocol-release.json digest`);
  }
  assets.push({ name, source: `${repositorySchemaDirectory}/${name}`, digest: sha256(bytes) });
}
assets.push(
  { name: "protocol-release.json", source: "packages/protocol/protocol-release.json", digest: sha256(manifest.bytes) },
  { name: "release.json", source: "release.json", digest: sha256(release.bytes) }
);
if (new Set(assets.map(({ name }) => name)).size !== assets.length) {
  fail("Release asset names collide");
}

await mkdir(outputRoot, { recursive: true });
if ((await readdir(outputRoot)).length > 0) fail(`${outputRoot} must be empty`);

for (const asset of assets) {
  const target = path.join(outputRoot, asset.name);
  await copyFile(path.join(sourceRoot, asset.source), target);
  if (sha256(await readFile(target)) !== asset.digest) {
    fail(`Copied ${asset.name} does not match the committed bytes`);
  }
  console.log(`${asset.digest}  ${asset.name}`);
}

console.log(
  `Collected ${assets.length} SeedSpec ${releaseVersion} release assets: `
  + `${listedSchemas.length} schema files checked against protocol-release.json, `
  + "protocol-release.json, and release.json."
);
