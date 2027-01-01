import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import {
  applyProjectUpdates,
  computePackageDigest,
  computeSingleFileDigest,
  flattenManifest,
  flattenPackage,
  formatInspection,
  initPackage,
  inspectPackage,
  inspectSpecSource,
  loadOrCreateProject,
  loadProject,
  resolveProjectFile,
  saveProject,
  validatePackage,
  validateProject,
  validateSpecSource
} from "../src/index.js";

async function workspace() {
  return mkdtemp(path.join(os.tmpdir(), "seedspec-0.6-"));
}

async function put(root, relativePath, content) {
  const target = path.join(root, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
  return target;
}

function minimumFrontmatter(id = "minimum") {
  return `id: ${id}
name: Minimum
kind: application
version: "1.0.0"`;
}

test("a single SPEC.md with a dotted ID and custom kind is a complete package", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: acme.dashboard-builder
name: Minimum
kind: product-spec
version: "1.0.0"
---
# Minimum

Keep the package small.
`);

  const record = await validatePackage(root);
  assert.equal(record.manifest.id, "acme.dashboard-builder");
  assert.equal(record.manifest.name, "Minimum");
  assert.equal(record.manifest.kind, "product-spec");
  assert.equal(record.manifest.version, "1.0.0");
  assert.equal(record.manifest.target_protocol, undefined);
  assert.equal(record.manifestPath, null);
  assert.match(record.definition, /Keep the package small/u);
  assert.equal(record.digest, await computePackageDigest(root));
});

test("kind may be omitted from a complete package", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
id: no-kind
name: No kind
version: "1.0.0"
---
# No kind

Keep the package small.
`);
  const record = await validatePackage(root);
  assert.equal(record.manifest.kind, undefined);
  const inspection = await inspectPackage(root);
  assert.equal(inspection.kind, null);
});

test("SPEC.md overrides the base manifest and arrays replace", async () => {
  const root = await workspace();
  await put(root, "seedspec.yaml", `id: merged
name: Base name
kind: workflow
version: "1.0.0"
target_protocol: "0.6"
configuration:
  variables:
    - id: base-value
      type: string
      description: Base value.
`);
  await put(root, "SPEC.md", `---
name: Frontmatter name
configuration:
  variables:
    - id: selected-value
      type: boolean
      description: Selected value.
      default: false
      example: true
---
# Merged
`);

  const record = await validatePackage(root);
  assert.equal(record.manifest.version, "1.0.0");
  assert.equal(record.manifest.name, "Frontmatter name");
  assert.deepEqual(
    record.manifest.configuration.variables.map(({ id }) => id),
    ["selected-value"]
  );
  assert.deepEqual(
    record.provenance.overrides.map(({ path: field }) => field).sort(),
    ["$.configuration.variables", "$.name"]
  );
  assert.match(record.provenance.sources["$.version"].file, /seedspec\.yaml$/u);
  assert.match(record.provenance.sources["$.name"].file, /SPEC\.md$/u);

  const inspection = await inspectPackage(root);
  assert.equal(inspection.overrides.length, 2);
  assert.equal(inspection.resolved_manifest.name, "Frontmatter name");
  assert.match(inspection.sources.values["$.version"].file, /seedspec\.yaml$/u);
});

test("external sections expand in declaration order for every structured subject", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
${minimumFrontmatter("sections")}
configuration:
  sections:
    - id: inline-config
      variables:
        - id: enabled
          type: boolean
          description: Enable the feature.
          default: true
    - id: external-config
      path: configuration/external.yaml
success:
  sections:
    - id: acceptance
      path: success/acceptance.yaml
capabilities:
  sections:
    - id: behavior
      path: capabilities/behavior.yaml
tasks:
  sections:
    - id: first
      items:
        - id: inspect
          instruction: Inspect the package.
          capabilities: [reporting]
          success_criteria: [complete]
    - id: second
      path: tasks/second.yaml
---
# Sections [success:complete]

Implement the declared behavior.
`);
  await put(root, "configuration/external.yaml", `variables:
  - id: recipients
    type: array
    items:
      type: string
    description: Report recipients.
    example: [operations]
`);
  await put(root, "success/acceptance.yaml", `criteria:
  - id: complete
    description: The implementation is complete.
`);
  await put(root, "capabilities/behavior.yaml", `items:
  - id: reporting
    name: Reporting
    description: Produces the report.
    outcomes:
      - id: result
        description: A report is available.
    success_criteria: [complete]
`);
  await put(root, "tasks/second.yaml", `items:
  - id: implement
    instruction: Implement the package.
    capabilities: [reporting]
    success_criteria: [complete]
`);

  const record = await validatePackage(root);
  assert.deepEqual(
    record.manifest.configuration.variables.map(({ id }) => id),
    ["enabled", "recipients"]
  );
  assert.deepEqual(record.manifest.tasks.items.map(({ id }) => id), ["inspect", "implement"]);
  assert.deepEqual(record.manifest.capabilities.items.map(({ id }) => id), ["reporting"]);
  assert.equal(record.provenance.sections.length, 6);
});

test("configuration defaults, examples, options, and arrays are type checked", async () => {
  const valid = await workspace();
  await put(valid, "SPEC.md", `---
${minimumFrontmatter("configuration")}
configuration:
  variables:
    - id: frequency
      name: Frequency
      type: string
      description: Report frequency.
      required: true
      default: daily
      example: weekly
      options: [daily, weekly]
    - id: recipients
      type: array
      items:
        type: string
      description: Report recipients.
      default: [operations]
---
# Configuration
`);
  await validatePackage(valid);

  const invalid = await workspace();
  await put(invalid, "SPEC.md", `---
${minimumFrontmatter("invalid-configuration")}
configuration:
  variables:
    - id: frequency
      type: string
      description: Report frequency.
      default: monthly
      options: [daily, weekly]
---
# Invalid configuration
`);
  await assert.rejects(validatePackage(invalid), { code: "INVALID_CONFIGURATION_VALUE" });
});

test("success anchors connect prose to criteria and ignore code", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
${minimumFrontmatter("anchors")}
success:
  criteria:
    - id: configured-destination
      description: Delivery uses the configured destination.
    - id: unanchored
      description: Another condition holds.
---
# Delivery [success:configured-destination]

Use the configured destination.

\`[success:not-an-anchor]\`

\\[success:also-not-an-anchor]

\`\`\`
[success:fenced-anchor]
\`\`\`
`);

  const inspection = await inspectPackage(root);
  assert.deepEqual(
    inspection.success_anchors.map(({ id, scope }) => ({ id, scope })),
    [{ id: "configured-destination", scope: "section" }]
  );
  assert.deepEqual(inspection.unanchored_success_criteria, ["unanchored"]);

  const invalid = await workspace();
  await put(invalid, "SPEC.md", `---
${minimumFrontmatter("unknown-anchor")}
---
# Invalid [success:missing]
`);
  await assert.rejects(validatePackage(invalid), { code: "INVALID_SUCCESS_ANCHOR" });
});

test("long invalid identifiers and anchor-like text are rejected in linear time", async () => {
  const invalid = `a.${"a".repeat(157)}!`;
  const elapsed = async (run) => {
    const started = performance.now();
    await run();
    return performance.now() - started;
  };

  const warm = await workspace();
  await put(warm, "SPEC.md", `---
${minimumFrontmatter("warm")}
---
# Warm
`);
  await validatePackage(warm);

  const packageId = await workspace();
  await put(packageId, "SPEC.md", `---
${minimumFrontmatter(JSON.stringify(invalid))}
---
# Invalid identifier
`);
  const criterionId = await workspace();
  await put(criterionId, "SPEC.md", `---
${minimumFrontmatter("criterion-id")}
success:
  criteria:
    - id: "${invalid}"
      description: The criterion ID is invalid.
---
# Invalid criterion
`);
  const extensionKey = await workspace();
  await put(extensionKey, "SPEC.md", `---
${minimumFrontmatter("extension-key")}
extensions:
  "acme.a.${"a".repeat(152)}!": {}
---
# Invalid extension key
`);
  for (const root of [packageId, criterionId, extensionKey]) {
    const duration = await elapsed(() => assert.rejects(validatePackage(root), { code: "INVALID_MANIFEST" }));
    assert.ok(duration < 1000, `rejection took ${duration.toFixed(0)} ms`);
  }

  const prose = await workspace();
  await put(prose, "SPEC.md", `---
${minimumFrontmatter("anchor-text")}
---
# Anchor-like text

This text is not an anchor: [success:${invalid}]
`);
  const duration = await elapsed(async () => {
    const inspection = await inspectPackage(prose);
    assert.deepEqual(inspection.success_anchors, []);
  });
  assert.ok(duration < 1000, `anchor scan took ${duration.toFixed(0)} ms`);
});

test("context modules use direct entrypoints, optional formats, and local applicability", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
${minimumFrontmatter("context")}
success:
  criteria:
    - id: complete
      description: The work is complete.
capabilities:
  items:
    - id: reporting
      name: Reporting
      description: Produces a report.
      success_criteria: [complete]
context_modules:
  - id: implementation-guidance
    type: skill
    description: Implementation guidance.
    path: context-modules/implementation-guidance/SKILL.md
    format:
      id: agent-skills
      path: formats/agent-skills.md
      url: https://agentskills.io/specification
    applies_to:
      stages: [implementation]
      capabilities: [reporting]
  - id: cloudflare-worker
    type: implementation-profile
    description: Realize the package on Cloudflare Workers.
    path: context-modules/cloudflare-worker/PROFILE.md
  - id: evaluation
    type: evaluation
    description: Evaluate completion.
    path: context-modules/evaluation/EVAL.md
    applies_to:
      stages: [verification]
      success_criteria: [complete]
---
# Context [success:complete]
`);
  await put(root, "context-modules/implementation-guidance/SKILL.md", "# Guidance\n");
  await put(
    root,
    "context-modules/cloudflare-worker/PROFILE.md",
    "Use Cloudflare Workers. No profile headings are required.\n"
  );
  await put(root, "context-modules/evaluation/EVAL.md", "# Evaluation\n");
  await put(root, "formats/agent-skills.md", "# Agent Skills format\n");

  const record = await validatePackage(root);
  assert.deepEqual(
    record.manifest.context_modules.map(({ type }) => type),
    ["skill", "implementation-profile", "evaluation"]
  );

  const invalid = await workspace();
  await put(invalid, "SPEC.md", `---
${minimumFrontmatter("invalid-profile")}
target_protocol: "0.6"
context_modules:
  - id: profile
    type: implementation-profile
    description: Invalid profile entrypoint.
    path: context-modules/profile/SKILL.md
---
# Invalid profile
`);
  await put(invalid, "context-modules/profile/SKILL.md", "# Not a profile\n");
  await assert.rejects(validatePackage(invalid), { code: "INVALID_CONTEXT_MODULE_PATH" });
});

test("optional bundled packages preserve independent identity and provenance", async () => {
  const root = await workspace();
  const child = path.join(root, "bundled-packages", "child");
  await put(child, "SPEC.md", `---
id: child
name: Child
kind: feature
version: "2.0.0"
capabilities:
  items:
    - id: ready
      name: Ready
      description: Reports readiness.
---
# Child
`);
  const childDigest = await computePackageDigest(child);
  await put(root, "SPEC.md", `---
${minimumFrontmatter("parent")}
bundled_packages:
  - id: child
    version: "2.0.0"
    digest: ${childDigest}
    path: bundled-packages/child/SPEC.md
    optional: true
---
# Parent
`);

  const record = await validatePackage(root);
  assert.equal(record.bundledPackages[0].record.manifest.id, "child");
  assert.equal(record.bundledPackages[0].record.digest, childDigest);
  const inspection = await inspectPackage(root);
  assert.equal(inspection.bundled_packages[0].optional, true);
});

test("flatten produces a self-contained manifest source", async () => {
  const root = await workspace();
  await put(root, "seedspec.yaml", `${minimumFrontmatter("flattened")}
tasks:
  sections:
    - id: work
      path: tasks/work.yaml
`);
  await put(root, "SPEC.md", "# Flattened\n");
  await put(root, "tasks/work.yaml", `items:
  - id: work
    instruction: Do the work.
`);
  const record = await validatePackage(root);
  const flattened = flattenManifest(record);
  const output = await workspace();
  await put(output, "SPEC.md", flattened);
  const flattenedRecord = await validatePackage(output);

  assert.equal(flattenedRecord.manifest.id, "flattened");
  assert.deepEqual(flattenedRecord.manifest.tasks.items.map(({ id }) => id), ["work"]);
  assert.match(await readFile(path.join(output, "SPEC.md"), "utf8"), /Generated from sha256:/u);
});

test("duplicate YAML keys and unresolved references are invalid", async () => {
  const duplicate = await workspace();
  await put(duplicate, "SPEC.md", `---
id: duplicate
id: other
name: Duplicate
kind: application
version: "1.0.0"
---
# Duplicate
`);
  await assert.rejects(validatePackage(duplicate), { code: "INVALID_YAML" });

  const reference = await workspace();
  await put(reference, "SPEC.md", `---
${minimumFrontmatter("reference")}
tasks:
  items:
    - id: work
      instruction: Do the work.
      success_criteria: [missing]
---
# Reference
`);
  await assert.rejects(validatePackage(reference), { code: "INVALID_CROSS_REFERENCE" });
});

test("referenced files cannot traverse package symlinks", async () => {
  const root = await workspace();
  const outside = await workspace();
  await put(outside, "tasks.yaml", "items: []\n");
  await put(root, "SPEC.md", `---
${minimumFrontmatter("symlink")}
tasks:
  sections:
    - id: escaped
      path: tasks/escaped.yaml
---
# Symlink
`);
  await mkdir(path.join(root, "tasks"), { recursive: true });
  await symlink(path.join(outside, "tasks.yaml"), path.join(root, "tasks", "escaped.yaml"));
  await assert.rejects(validatePackage(root), { code: "UNSAFE_PACKAGE_CONTENT" });
});

test("init writes a minimum SPEC.md without kind", async () => {
  const root = await workspace();
  const created = await initPackage(root, { id: "started", name: "Started" });
  const spec = await readFile(created.specPath, "utf8");
  assert.equal(created.id, "started");
  assert.match(spec, /^---\nid: started\nname: Started\nversion: "0\.1\.0"\n---/u);
  assert.doesNotMatch(spec, /^kind:/mu);
  const record = await validatePackage(root);
  assert.equal(record.manifest.kind, undefined);
  await assert.rejects(initPackage(root), { code: "INIT_EXISTS" });
});

test("project state stays outside the package and validates selections", async () => {
  const root = await workspace();
  const child = path.join(root, "bundled-packages", "child");
  await put(child, "SPEC.md", `---
id: child
name: Child
version: "1.0.0"
---
# Child
`);
  const childDigest = await computePackageDigest(child);
  await put(root, "SPEC.md", `---
id: parent
name: Parent
version: "1.0.0"
configuration:
  variables:
    - id: timezone
      type: string
      description: IANA timezone.
      default: America/Chicago
    - id: mode
      type: string
      description: Enforcement mode.
      options: [strict, lenient]
context_modules:
  - id: cloudflare-worker
    type: implementation-profile
    description: Realize the package on Cloudflare Workers.
    path: context-modules/cloudflare-worker/PROFILE.md
bundled_packages:
  - id: child
    version: "1.0.0"
    digest: ${childDigest}
    path: bundled-packages/child/SPEC.md
    optional: true
---
# Parent
`);
  await put(root, "context-modules/cloudflare-worker/PROFILE.md", "Use Cloudflare Workers.\n");

  await assert.rejects(
    resolveProjectFile(root, path.join(root, ".seedspec", "project.yaml")),
    { code: "PROJECT_INSIDE_PACKAGE" }
  );

  const workspaceRoot = await workspace();
  const file = path.join(workspaceRoot, ".seedspec", "project.yaml");
  const { project } = await loadOrCreateProject(root, file);
  const updated = applyProjectUpdates(project, {
    profile: "cloudflare-worker",
    sets: ["timezone=America/Chicago", "mode=strict"],
    enable: ["child"]
  });
  updated.package.digest = null;
  const report = await validateProject(updated, root);
  assert.equal(report.status, "pass");
  updated.package.digest = report.package.digest;
  await saveProject(file, updated);
  const saved = await validateProject(await loadProject(file), root);
  assert.equal(saved.status, "pass");
  assert.equal(saved.project.profile, "cloudflare-worker");
  assert.equal(saved.project.configuration.timezone, "America/Chicago");
  assert.deepEqual(saved.project.optional_packages, ["child"]);

  const invalid = applyProjectUpdates(updated, { sets: ["mode=unknown"] });
  invalid.package.digest = null;
  const failed = await validateProject(invalid, root);
  assert.equal(failed.status, "fail");
  assert.equal(failed.issues[0].code, "INVALID_CONFIGURATION_VALUE");
});

test("metadata.derived_from validates single and array remix provenance", async () => {
  const singleRoot = await workspace();
  await put(singleRoot, "SPEC.md", `---
id: remix-one
name: Remix one
version: "1.0.0"
metadata:
  license: MIT
  derived_from:
    id: example.changelog-notes
    version: 3.0.0
    digest: sha256:7b485074e26baefca4a773eec285014384c221b1326f7927279f9c7f34d9c64b
---
# Remix one
`);
  const single = await validatePackage(singleRoot);
  assert.equal(single.manifest.metadata.derived_from.id, "example.changelog-notes");

  const multiRoot = await workspace();
  await put(multiRoot, "SPEC.md", `---
id: remix-multi
name: Remix multi
version: "1.0.0"
metadata:
  derived_from:
    - id: example.changelog-notes
      version: "3.0.0"
      digest: sha256:7b485074e26baefca4a773eec285014384c221b1326f7927279f9c7f34d9c64b
      url: https://example.com/changelog-notes
    - id: acme.kpi-strip
      version: "1.1.0"
      digest: sha256:4dc5c67e8b09579b7e93ebf90ba86d59a9ce7708488a5625d86b74bda3dfa44a
---
# Remix multi
`);
  const inspected = await inspectPackage(multiRoot);
  assert.equal(inspected.metadata.derived_from.length, 2);
  assert.match(
    formatInspection(inspected),
    /Derived from: example\.changelog-notes@3\.0\.0, acme\.kpi-strip@1\.1\.0/u
  );

  const emptyRoot = await workspace();
  await put(emptyRoot, "SPEC.md", `---
id: bad-remix
name: Bad remix
version: "1.0.0"
metadata:
  derived_from: []
---
# Bad remix
`);
  await assert.rejects(validatePackage(emptyRoot), { code: "INVALID_MANIFEST" });

  const missingDigestRoot = await workspace();
  await put(missingDigestRoot, "SPEC.md", `---
id: bad-remix-digest
name: Bad remix digest
version: "1.0.0"
metadata:
  derived_from:
    id: upstream
    version: "1.0.0"
---
# Bad remix digest
`);
  await assert.rejects(validatePackage(missingDigestRoot), { code: "INVALID_MANIFEST" });
});

test("prerequisites support inline items, external sections, and capability validation", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
${minimumFrontmatter("prereq-pkg")}
capabilities:
  items:
    - id: changelog
      name: Changelog
      description: Compiles release notes.
prerequisites:
  sections:
    - id: external-systems
      items:
        - id: git-repo
          domain: git
          access: read
          required: true
          description: Read commit and PR history.
          capabilities: [changelog]
    - id: optional-systems
      path: prerequisites/optional.yaml
---
# Changelog

Generates release notes.
`);
  await put(root, "prerequisites/optional.yaml", `items:
  - id: issue-tracker
    domain: issue-tracker
    access: read
    required: false
    description: Cross-reference completed tickets.
    when_missing: Fall back to commit messages and PR titles.
    capabilities: [changelog]
`);

  const record = await validatePackage(root);
  assert.deepEqual(
    record.manifest.prerequisites.items.map(({ id }) => id),
    ["git-repo", "issue-tracker"]
  );
  const inspection = await inspectPackage(root);
  assert.equal(inspection.prerequisites.items.length, 2);
  assert.match(formatInspection(inspection), /Prerequisites: 2/u);

  const badCap = await workspace();
  await put(badCap, "SPEC.md", `---
${minimumFrontmatter("bad-prereq")}
prerequisites:
  items:
    - id: git-repo
      description: Read commit history.
      capabilities: [unknown-cap]
---
# Bad prereq
`);
  await assert.rejects(validatePackage(badCap), { code: "INVALID_CROSS_REFERENCE" });

  const dupId = await workspace();
  await put(dupId, "SPEC.md", `---
${minimumFrontmatter("dup-prereq")}
prerequisites:
  items:
    - id: git-repo
      description: First git repo.
    - id: git-repo
      description: Duplicate git repo.
---
# Dup prereq
`);
  await assert.rejects(validatePackage(dupId), { code: "DUPLICATE_ID" });
});

test("structured configuration shapes, JSON Schemas, synthetic previews, and project bindings validate offline", async () => {
  const root = await workspace();
  await put(root, "SPEC.md", `---
${minimumFrontmatter("structured-config")}
configuration:
  variables:
    - id: release-window
      type: object
      description: Release window metadata.
      required: true
      schema:
        type: object
        required: [label, start_date]
        properties:
          label:
            type: string
            minLength: 1
          start_date:
            type: string
            format: date
        additionalProperties: false
      default:
        start_date: "2026-08-01"
        label: "v2.4.0"
      options:
        - label: "v2.4.0"
          start_date: "2026-08-01"
        - label: "v2.5.0"
          start_date: "2026-08-15"
    - id: entries
      type: array
      description: Changelog entries.
      items:
        type: object
        schema:
          type: object
          required: [title, category]
          properties:
            title:
              type: string
            category:
              enum: [feature, fix]
          additionalProperties: false
      example:
        - title: Added dark mode
          category: feature
    - id: tags
      type: array
      description: Release tags validated purely by top-level schema.
      schema:
        type: array
        minItems: 1
        items:
          type: string
          pattern: "^[a-z0-9-]+$"
      example: [stable]
preview:
  description: Synthetic Q3 changelog preview.
  configuration:
    release-window:
      label: "v2.5.0"
      start_date: "2026-08-15"
    entries:
      - title: Fix crash on startup
        category: fix
    tags: [release-candidate]
  data:
    kpi_strip:
      merged_prs: 12
---
# Structured config

Uses object and array schemas with synthetic preview data.
`);

  const record = await validatePackage(root);
  assert.equal(record.manifest.preview.data.kpi_strip.merged_prs, 12);
  const inspection = await inspectPackage(root);
  assert.equal(inspection.preview.description, "Synthetic Q3 changelog preview.");
  assert.match(formatInspection(inspection), /Preview: yes/u);

  const projectRoot = await workspace();
  const projectFile = path.join(projectRoot, ".seedspec", "project.yaml");
  const { project } = await loadOrCreateProject(root, projectFile);
  const validProject = applyProjectUpdates(project, {
    sets: [
      'release-window={"label":"v2.5.0","start_date":"2026-08-15"}',
      'entries=[{"title":"Ship v2.5","category":"feature"}]'
    ]
  });
  validProject.package.digest = null;
  const passReport = await validateProject(validProject, root);
  assert.equal(passReport.status, "pass");

  const invalidProject = applyProjectUpdates(project, {
    sets: ['entries=[{"title":"Broken","category":"unknown"}]']
  });
  invalidProject.package.digest = null;
  const failReport = await validateProject(invalidProject, root);
  assert.equal(failReport.status, "fail");
  assert.equal(failReport.issues[0].code, "INVALID_CONFIGURATION_VALUE");

  const unsafeRegex = await workspace();
  await put(unsafeRegex, "SPEC.md", `---
${minimumFrontmatter("unsafe-regex")}
configuration:
  variables:
    - id: code
      type: string
      description: Unsafe pattern.
      schema:
        type: string
        pattern: "(a+)+"
---
# Unsafe
`);
  await assert.rejects(validatePackage(unsafeRegex), { code: "INVALID_CONFIGURATION_SCHEMA" });

  const remoteRef = await workspace();
  await put(remoteRef, "SPEC.md", `---
${minimumFrontmatter("remote-ref")}
configuration:
  variables:
    - id: payload
      type: object
      description: Remote ref must fail offline.
      schema:
        $ref: "https://example.com/remote.schema.json"
---
# Remote ref
`);
  await assert.rejects(validatePackage(remoteRef), { code: "INVALID_CONFIGURATION_SCHEMA" });

  const badType = await workspace();
  await put(badType, "SPEC.md", `---
${minimumFrontmatter("bad-schema-type")}
configuration:
  variables:
    - id: payload
      type: object
      description: Conflicting schema type.
      schema:
        type: string
---
# Bad type
`);
  await assert.rejects(validatePackage(badType), { code: "INVALID_CONFIGURATION_SCHEMA" });

  const badDate = await workspace();
  await put(badDate, "SPEC.md", `---
${minimumFrontmatter("bad-date-format")}
configuration:
  variables:
    - id: release-window
      type: object
      description: Release window metadata.
      schema:
        type: object
        required: [start_date]
        properties:
          start_date:
            type: string
            format: date
      example:
        start_date: not-a-date
---
# Bad date
`);
  await assert.rejects(validatePackage(badDate), { code: "INVALID_CONFIGURATION_VALUE" });

  const unknownPreviewVar = await workspace();
  await put(unknownPreviewVar, "SPEC.md", `---
${minimumFrontmatter("unknown-preview-var")}
preview:
  configuration:
    nonexistent: true
---
# Unknown preview var
`);
  await assert.rejects(validatePackage(unknownPreviewVar), { code: "INVALID_CROSS_REFERENCE" });

  const invalidPreviewVal = await workspace();
  await put(invalidPreviewVal, "SPEC.md", `---
${minimumFrontmatter("invalid-preview-val")}
configuration:
  variables:
    - id: count
      type: integer
      description: Positive count.
      schema:
        type: integer
        minimum: 1
preview:
  configuration:
    count: 0
---
# Invalid preview val
`);
  await assert.rejects(validatePackage(invalidPreviewVal), { code: "INVALID_CONFIGURATION_VALUE" });
});

test("single-file portable bundles support inline modules, inline children, and flatten --inline", async () => {
  const childSpec = `---
id: child-badge
name: Child badge
version: "1.0.0"
---
# Child badge

Renders a badge.
`;
  const childDigest = computeSingleFileDigest(childSpec);
  const portableSource = `---
id: portable-template
name: Portable template
version: "1.0.0"
context_modules:
  - id: runbook
    type: reference
    description: Inline runbook.
    inline: |
      # Runbook

      Follow these steps.
  - id: worker-profile
    type: implementation-profile
    description: Inline profile.
    inline: |
      Deploy on a worker runtime.
bundled_packages:
  - id: child-badge
    version: "1.0.0"
    digest: ${childDigest}
    optional: true
    inline: |
      ---
      id: child-badge
      name: Child badge
      version: "1.0.0"
      ---
      # Child badge

      Renders a badge.
---
# Portable template

Self-contained single-file spec.
`;

  const fromSource = await validateSpecSource(portableSource, { label: "<stdin>" });
  const sharedDir = await workspace();
  await put(sharedDir, ".DS_Store", "macOS junk");
  await put(sharedDir, "notes.txt", "unrelated sibling file");
  const standaloneFile = await put(sharedDir, "template.spec.md", portableSource);
  const fromFile = await validatePackage(standaloneFile);

  const cleanDir = await workspace();
  await put(cleanDir, "SPEC.md", portableSource);
  const fromDir = await validatePackage(cleanDir);

  assert.equal(fromSource.digest, fromFile.digest);
  assert.equal(fromFile.digest, fromDir.digest);
  assert.equal(fromFile.mode, "single-file");
  assert.equal(fromDir.mode, "directory");

  const inspected = await inspectSpecSource(portableSource);
  assert.equal(inspected.bundled_packages[0].inline, true);
  assert.equal(inspected.bundled_packages[0].id, "child-badge");

  const projWorkspace = await workspace();
  const projFile = path.join(projWorkspace, ".seedspec", "project.yaml");
  const { project } = await loadOrCreateProject(standaloneFile, projFile);
  const updated = applyProjectUpdates(project, {
    profile: "worker-profile",
    enable: ["child-badge"]
  });
  updated.package.digest = null;
  const projReport = await validateProject(updated, standaloneFile);
  assert.equal(projReport.status, "pass");
  await assert.rejects(
    resolveProjectFile(standaloneFile, standaloneFile),
    { code: "PROJECT_INSIDE_PACKAGE" }
  );

  await assert.rejects(validateSpecSource(`---
${minimumFrontmatter("bad-single-file")}
context_modules:
  - id: guide
    type: reference
    description: External path.
    path: context-modules/guide/GUIDE.md
---
# Bad
`), { code: "INVALID_SINGLE_FILE_REFERENCE" });

  await assert.rejects(validateSpecSource(`---
${minimumFrontmatter("empty-inline")}
context_modules:
  - id: empty
    type: reference
    description: Whitespace only.
    inline: "   \\n  "
---
# Empty inline
`), { code: "EMPTY_CONTEXT_MODULE" });

  await assert.rejects(validateSpecSource(`---
${minimumFrontmatter("bad-inline-digest")}
bundled_packages:
  - id: child-badge
    version: "1.0.0"
    digest: sha256:0000000000000000000000000000000000000000000000000000000000000000
    inline: |
      ---
      id: child-badge
      name: Child badge
      version: "1.0.0"
      ---
      # Child badge
---
# Bad digest
`), { code: "BUNDLED_PACKAGE_IDENTITY_MISMATCH" });

  const dirPkg = await workspace();
  const childDir = path.join(dirPkg, "bundled-packages", "child-badge");
  await put(childDir, "SPEC.md", childSpec);
  await put(dirPkg, "context-modules/runbook/RUNBOOK.md", "# Runbook\n\nCheck release window.\n");
  await put(dirPkg, "SPEC.md", `---
id: dir-pkg
name: Dir pkg
version: "1.0.0"
context_modules:
  - id: runbook
    type: reference
    description: External runbook.
    path: context-modules/runbook/RUNBOOK.md
bundled_packages:
  - id: child-badge
    version: "1.0.0"
    digest: ${childDigest}
    path: bundled-packages/child-badge/SPEC.md
---
# Dir pkg

Original body.
`);
  const inlinedSpec = await flattenPackage(dirPkg, { inline: true });
  const validatedInlined = await validateSpecSource(inlinedSpec);
  assert.equal(validatedInlined.manifest.context_modules[0].path, undefined);
  assert.match(validatedInlined.manifest.context_modules[0].inline, /Check release window/u);
  assert.equal(validatedInlined.manifest.bundled_packages[0].path, undefined);
  assert.equal(validatedInlined.manifest.bundled_packages[0].digest, childDigest);

  await put(dirPkg, "context-modules/runbook/helper.sh", "echo hi\n");
  await assert.rejects(
    flattenPackage(dirPkg, { inline: true }),
    { code: "CANNOT_INLINE_MODULE" }
  );

  const multiParent = await workspace();
  const multiChild = path.join(multiParent, "bundled-packages", "rich-child");
  await put(multiChild, "tasks/steps.yaml", `items:
  - id: verify
    instruction: Verify output.
`);
  await put(multiChild, "context-modules/notes/NOTES.md", "# Child notes\n");
  await put(multiChild, "SPEC.md", `---
id: rich-child
name: Rich child
version: "1.0.0"
tasks:
  sections:
    - id: steps
      path: tasks/steps.yaml
context_modules:
  - id: notes
    type: reference
    description: Child notes.
    path: context-modules/notes/NOTES.md
---
# Rich child
`);
  const multiChildDigest = await computePackageDigest(multiChild);
  await put(multiParent, "SPEC.md", `---
id: multi-parent
name: Multi parent
version: "1.0.0"
bundled_packages:
  - id: rich-child
    version: "1.0.0"
    digest: ${multiChildDigest}
    path: bundled-packages/rich-child/SPEC.md
---
# Multi parent
`);
  const flattenedMulti = await flattenPackage(multiParent, { inline: true });
  const validatedMulti = await validateSpecSource(flattenedMulti);
  assert.equal(validatedMulti.bundledPackages[0].record.manifest.tasks.items[0].id, "verify");
  assert.match(
    validatedMulti.bundledPackages[0].record.manifest.context_modules[0].inline,
    /Child notes/u
  );
});
