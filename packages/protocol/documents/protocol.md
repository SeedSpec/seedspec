# SeedSpec Protocol 0.7

Status: experimental (draft; unreleased)

Protocol 0.7 packages authored specification prose with a small set of
tool-readable declarations. `SPEC.md` is the required package entrypoint.

## Package structure

A package can be stored as a directory or shared as a standalone single-file
Markdown specification.

The minimum directory package is:

```text
SPEC.md
```

Optional protocol locations in a directory package are:

```text
SPEC.md
seedspec.yaml
README.md
configuration/
prerequisites/
success/
tasks/
capabilities/
formats/
context-modules/
bundled-packages/
provenance/
```

A single-file package is one Markdown file (or UTF-8 stream) containing YAML
frontmatter and nonempty Markdown prose. Single-file packages do not read
sibling files and must not declare external `path` references for sections,
context modules, format documentation, or bundled packages. They may carry
inline sections, inline `context_modules`, and inline `bundled_packages`.

`SPEC.md` contains optional YAML frontmatter and nonempty Markdown prose. The
prose has no required headings or section structure.

## Package fields

The minimum manifest is:

```yaml
id: daily-report
name: Daily report
version: "1.0.0"
```

Required fields are:

- `id`: stable author-chosen package identifier;
- `name`: human-readable package name; and
- `version`: semantic package version.

Identifiers can contain lowercase letters, numbers, hyphens, and periods.
Namespacing is allowed but not required. Identifier syntax does not establish
publisher authority or namespace ownership.

Optional package fields are:

```yaml
kind: application
target_protocol: "0.7"
description: Produces and delivers a daily report.
metadata:
  license: MIT
  homepage: https://example.com/daily-report
  repository: https://github.com/example/daily-report
  documentation: https://docs.example.com/daily-report
  derived_from:
    id: example.report-template
    version: "3.0.0"
    digest: sha256:7b485074e26baefca4a773eec285014384c221b1326f7927279f9c7f34d9c64b
```

When `target_protocol` is present, it names the family whose rules the package
follows: `"0.7"`, `"0.6"`, or `"0.5"`. A 0.7 runtime validates a `"0.6"`
package under 0.6 rules, with the exact 0.6.3 schemas: the 0.7 types, host
and unknown types, and root `linked_files` are invalid, the `design` and
`implementation-profile` entrypoint names are required, and no hint
diagnostics are reported. It validates a `"0.5"` package under 0.5 rules: it
rejects the `design` type and does not check module content against formats.
When absent, the installed runtime still supplies the exact schema and its own
family's rules. The exact release is an installed-runtime identity, not a
package field.

`kind` is an optional package-shape hint. Built-in values are:

```text
solution
application
feature
component
workflow
automation
configuration
integration
```

Custom kinds use the same identifier syntax. A kind is a grouping and
presentation hint only. It does not impose kind-specific validity rules or
determine composition position. Omitting it is valid.

### Metadata and remix provenance

`metadata` accepts optional `license`, `homepage`, `repository`,
`documentation`, and `derived_from`.

`derived_from` records one parent SeedSpec coordinate or a nonempty list of
unique parent coordinates for multi-seed derivations. Each coordinate requires
`id`, `version`, and lowercase `sha256:` `digest`, and accepts an optional
`url` URI.

Metadata is descriptive. It does not prove license validity, publisher
identity, repository ownership, document trust, or parent-package existence.
Tools must not fetch `derived_from` URLs or attempt to resolve parent packages
during validation.

## Manifest sources

For directory packages, tools load manifest sources in this order:

1. Load root `seedspec.yaml` when it exists.
2. Load YAML frontmatter from root `SPEC.md`.
3. Merge the frontmatter over the base manifest.
4. Validate the resolved manifest.

For single-file packages, tools load YAML frontmatter only from that file or
stream and ignore sibling files.

Mappings merge recursively. Frontmatter arrays, scalars, YAML `null`, and
mismatched types replace the base value. Arrays never merge by identity,
position, or inferred meaning.

Each source must contain a YAML mapping. Duplicate YAML keys are invalid. The
resolved manifest must contain every required package field.

All paths in a directory package resolve from the package root. The package
digest covers both manifest sources and all other package files.

## Inline collections and sections

Configuration, prerequisites, success, tasks, and capabilities use one
expansion rule.

A subject contains its inline collection or `sections`. It cannot contain both.
Each section contains its inline collection or `path`. It cannot contain both.
Sections cannot contain sections.

Example:

```yaml
tasks:
  sections:
    - id: setup
      name: Setup
      items:
        - id: initialize
          instruction: Initialize the project.
    - id: delivery
      path: tasks/delivery.yaml
```

`tasks/delivery.yaml` contains only:

```yaml
items:
  - id: deploy
    instruction: Deploy the project.
```

Tools insert external items at the section position. Section names affect
presentation only. Sections do not create namespaces, dependencies, or
execution branches.

| Subject | Collection | Directory |
| --- | --- | --- |
| Configuration | `variables` | `configuration/` |
| Prerequisites | `items` | `prerequisites/` |
| Success | `criteria` | `success/` |
| Tasks | `items` | `tasks/` |
| Capabilities | `items` | `capabilities/` |

External section files must use YAML and contain only the expected collection.
Single-file packages may use inline sections but must not use external `path`
sections.

## Configuration

Configuration declares selectable package inputs:

```yaml
configuration:
  variables:
    - id: frequency
      name: Frequency
      description: Frequency used to generate the report.
      type: string
      required: true
      default: daily
      example: weekly
      options: [daily, weekly]

    - id: recipients
      description: Destinations that receive the report.
      type: array
      items:
        type: string
      default: [operations]

    - id: release-window
      description: Structured release metadata populated during adoption.
      type: object
      schema:
        type: object
        required: [label, start_date]
        properties:
          label:
            type: string
          start_date:
            type: string
            format: date
        additionalProperties: false
      example:
        label: "2026-W33"
        start_date: "2026-08-10"
```

Each variable requires `id`, `type`, and `description`. `name`, `required`,
`default`, `example`, `options`, `schema`, and array `items` are conditional or
optional.

Supported types are `string`, `integer`, `number`, `boolean`, `array`, and
`object`. Array variables require `items`, `schema`, or both. Supported `items`
types are `string`, `integer`, `number`, `boolean`, `object`, and `array`, and
`items` may include an optional JSON Schema `schema` object for each element.

Optional `schema` fields on a variable or its `items` contain an inline JSON
Schema Draft 2020-12 object. When present, the schema's top-level `type` (when
declared) must be consistent with the declared variable or item `type`. Tools
must compile and evaluate configuration schemas offline without fetching remote
`$ref` targets and must reject unsafe or invalid schemas.

`required` defaults to `false`. A default is intended behavior when the user
does not supply a value. An example is illustrative. Defaults, examples, and
options must match the declared `type`, array `items`, and any declared
`schema`. A default must appear in `options` when options exist.

Selected project values are project state. They are not written into the
package.

## Prerequisites

Prerequisites declare external systems, permissions, and fallback hints so an
adopter's host or agent can run a pre-flight readiness review before
realization:

```yaml
prerequisites:
  sections:
    - id: external-systems
      items:
        - id: git-repo
          domain: git
          access: read
          required: true
          description: Read commit and pull request history for the release window.
        - id: issue-tracker
          domain: issue-tracker
          access: read
          required: false
          description: Cross-reference completed tickets for the release window.
          when_missing: Fall back to git commit messages and pull request titles.
          capabilities: [daily-summary]
```

Each prerequisite requires `id` and `description`. Optional fields are:

- `name`: human-readable label;
- `domain`: author-chosen identifier naming the external system domain;
- `access`: one of `read`, `write`, `read-write`, `execute`, or `admin`;
- `required`: boolean defaulting to `true`;
- `when_missing`: guidance or fallback behavior when the prerequisite is
  unavailable; and
- `capabilities`: local capability IDs that depend on this prerequisite.

Prerequisite IDs must be unique within the package. Capability references must
resolve locally.

Prerequisites are declarative hints. They must not contain credentials,
secrets, or live adopter data. Validation checks structure and local references
only; it does not connect to external systems, verify permissions, or authorize
tool access.

## Synthetic preview

Optional top-level `preview` supplies synthetic sample inputs for host visual
previews and configuration binding validation:

```yaml
preview:
  description: Synthetic release summary using fictional sample inputs.
  configuration:
    frequency: weekly
    release-window:
      label: "2026-W33"
      start_date: "2026-08-10"
  data:
    highlights:
      - title: Sample entry
        category: feature
```

`preview` requires at least one of `description`, `configuration`, or `data`.

Every key in `preview.configuration` must match a declared `configuration`
variable ID, and its value must satisfy that variable's declared `type`,
`items`, `schema`, and `options`. `preview.data` accepts an arbitrary mapping
of synthetic sample payload data.

Preview entries are strictly synthetic illustrative data. Tools and implementing
agents must not treat `preview` as adopter selections, project state, real
author data, or verification evidence. Validation checks `preview.configuration`
bindings and cannot prove that `preview` contains no real personal or
organizational data.

## Success criteria

Success criteria are structured acceptance claims:

```yaml
success:
  criteria:
    - id: configured-destination
      description: The report is delivered to the configured destination.
```

A criterion has `id` and `description`. It defines what must be true. It does
not define an evaluation method or provide evidence that the claim is true.

### Prose anchors

The `SPEC.md` body can connect prose to a criterion:

```markdown
## Delivery [success:configured-destination]

Send the completed report to the configured destination.
```

The marker grammar is:

```text
[success:<criterion-id>]
```

An anchor in a heading applies to that section. An anchor in another Markdown
block applies to that block. Multiple anchors can reference one criterion, and
one block can reference multiple criteria.

Anchors inside fenced code, indented code, inline code, or escaped text are
ignored. Every recognized anchor must resolve to a declared criterion. A
criterion without an anchor remains valid and appears as an authoring or
inspection warning.

An anchor connects authored meaning. It does not direct code placement,
establish implementation conformance, or provide verification evidence.

## Capabilities

Capabilities describe observable package functionality:

```yaml
capabilities:
  items:
    - id: daily-summary
      name: Daily summary
      description: Produces and delivers a daily operational summary.
      outcomes:
        - id: delivery
          description: Delivers the report to the configured destination.
      success_criteria:
        - configured-destination
```

A capability requires `id`, `name`, and `description`. `outcomes` and
`success_criteria` are optional. Each outcome requires `id` and `description`.
Criterion references must resolve locally.

Capability IDs are package-local. Capabilities have no independent versions.
Their provenance is the declaring package ID, package version, and package
digest.

Protocol 0.7 does not define `provides` and `requires` capability sides or a
universal capability ontology. External system requirements belong in
`prerequisites` or specification prose.

## Tasks

Tasks provide ordered implementation guidance:

```yaml
tasks:
  items:
    - id: implement-summary
      instruction: Implement the daily summary.
      capabilities: [daily-summary]
      success_criteria: [configured-destination]
```

A task requires `id` and `instruction`. Capability and criterion references are
optional and must resolve locally.

Task order is significant. Tasks do not define dependencies, parallel
execution, retries, or branching. Profile-specific procedures belong in the
selected implementation-profile module.

## Context modules

Context modules provide addressable supporting Markdown, either referenced by
package path or embedded inline:

```yaml
context_modules:
  - id: delivery-evaluation
    type: evaluation
    description: Evaluates report delivery.
    path: context-modules/delivery-evaluation/EVAL.md
    format:
      id: evaluation-format
      version: "1"
      path: formats/evaluation-format.md
      url: https://example.com/evaluation-format
    applies_to:
      stages: [verification]
      capabilities: [daily-summary]
      success_criteria: [configured-destination]

  - id: release-runbook
    type: reference
    description: Operational checklist carried inside a single-file package.
    inline: |
      # Release runbook

      Verify the release window before generating output.
```

Every module requires `id`, `type`, `description`, and exactly one of `path` or
`inline`. The built-in types are:

```text
intent
skill
behavior
evaluation
policy
reference
implementation-profile
design
asset
fixture
connection
environment
dependency
```

The type picks the handler a consumer uses and the Markdown fallback. Showing,
loading, and listing a module need only its type. Compiling or enforcing it,
such as policy controls, evaluation commands, design themes, or behavior
judging, needs a known format whose content is valid. Every module remains
readable Markdown: a consumer that does not handle a type, or does not know or
cannot validate a declared format, presents the module as ordinary Markdown
and enforces nothing from it.

The declared type and the entrypoint file name are the author's hints, not
facts about the content. A consumer judges the content for itself: a module
declared as `reference` in a directory named `hubspot-ui` can still read as a
behavior, and the consumer may treat it as one. Validation checks a declared
type only where a declared format depends on it.

A type is any identifier. A type that contains a period, such as
`canvasview.template`, is host-defined: validation accepts it and reports it as
information (`HOST_MODULE_TYPE`), and a consumer that does not handle it reads
the module as Markdown. Any other type that is not built in is unknown:
validation accepts it with a warning (`UNKNOWN_MODULE_TYPE`) that names the
closest built-in type when one is close, so a typo such as `behaviour` still
surfaces. A module with a host-defined or unknown type cannot declare a
built-in format (`MODULE_FORMAT_TYPE_MISMATCH`); when the type is close to the
format's type, the error names it, so `conection` with
`dev.seedspec.connection` asks "Did you mean connection?".

When `path` is used, it points directly to a Markdown entrypoint under
`context-modules/` in a directory package. Its parent directory is the module
root. Modules may sit in grouping directories, such as
`context-modules/frontend/dialog/SKILL.md`; every module still has its own
`context_modules` entry. Files a module needs, such as data, code, references,
or token files, sit under its module root, and the module's Markdown points at
them by relative path (for example `./code/dialog.jsx`) so a consumer loads them
only when the Markdown sends it there. Code is material, not a module type.

A module root may hold dot paths (a path segment that starts with `.`), such
as `context-modules/dev-env/.devcontainer/devcontainer.json`, so material
whose own standard uses a hidden name travels as it is. Dot paths are invalid
everywhere else in a package (`UNSAFE_PACKAGE_CONTENT`): at the package root,
directly under `context-modules/` or a grouping directory, and under
`bundled-packages/` except inside a bundled child's own module roots. A module
whose entrypoint sits directly in `context-modules/` has no module root of its
own and allows none. Dot paths are covered by the digest like any other path,
and validation reports them in the content report. Symbolic links stay invalid
everywhere. Packages that target 0.6 or 0.5 allow no dot paths.

Each built-in type has a canonical entrypoint name. The name is singular when
the module is one thing and plural when it is a set read together, so
`ASSETS.md` and `FIXTURES.md` are plural and `BEHAVIOR.md` is singular. Either
form is accepted for every type except `skill`:

| Type | Canonical name | Also accepted without a warning |
| --- | --- | --- |
| `intent` | `INTENT.md` | `INTENTS.md` |
| `skill` | `SKILL.md` (required) | none |
| `behavior` | `BEHAVIOR.md` | `BEHAVIORS.md` |
| `evaluation` | `EVALUATION.md` | `EVALUATIONS.md`, `EVAL.md`, `EVALS.md` |
| `policy` | `POLICY.md` | `POLICIES.md` |
| `reference` | `REFERENCE.md` | `REFERENCES.md` |
| `implementation-profile` | `PROFILE.md` | `PROFILES.md` |
| `design` | `DESIGN.md` | none |
| `asset` | `ASSETS.md` | `ASSET.md` |
| `fixture` | `FIXTURES.md` | `FIXTURE.md` |
| `connection` | `CONNECTION.md` | `CONNECTIONS.md` |
| `environment` | `ENVIRONMENT.md` | `ENVIRONMENTS.md` |
| `dependency` | `DEPENDENCIES.md` | `DEPENDENCY.md` |

Any other Markdown file name is valid for every type except `skill`. A skill
module must use `SKILL.md` (`INVALID_CONTEXT_MODULE_PATH`), because Agent
Skills defines a skill as a directory that contains `SKILL.md`. No other
type's rules depend on its file name; the design format's token files and
generated table are found from the module root and the file's own content.
When a module of a built-in type uses a file name that is the canonical or
accepted name of a different type, validation accepts it with a warning
(`MODULE_FILE_NAME_HINT`). A host-defined or unknown type has no canonical name
to compare with, so it gets no file-name warning. Names are compared without
regard to letter case. `module-formats.json` lists the names
as `canonical_names`.

When `inline` is used, it contains nonempty Markdown content directly in the
manifest so the module travels inside a single-file `SPEC.md`. Inline content
remains untrusted input and must not be executed during validation, inspection,
or flattening.

`format` is optional. When present, it requires an `id` and can include a
`version`, a `path` under `formats/` (directory packages only) to local
documentation or, when it ends in `.json`, a bundled JSON Schema, an HTTPS
`url` for people to read, and, for a bring-your-own schema only, a `digest`
(`sha256:` of the bundled schema file bytes). The type picks the handler and
the Markdown fallback; a known format whose content is valid unlocks
compilation or enforcement. Format IDs are names, not URLs. Every format ID
that starts with `dev.seedspec.` is reserved for the built-in formats. Declaring
a format does not install or authorize tools.

Validation never uses the network. Tools must never fetch a format URL or a
schema; `url` is documentation only.

`applies_to` is optional. Its supported dimensions are lifecycle `stages`,
local `capabilities`, and local `success_criteria`. Values within one dimension
use OR. Present dimensions combine with AND. An omitted dimension is
unrestricted.

### Built-in module formats

The protocol release ships one standard format for each built-in module type,
with a JSON Schema for each, listed in `module-formats.json`. Authors are expected to
use them. Built-in formats are named `dev.seedspec.<type>`. A `dev.seedspec.`
ID or version that is not listed is an error (`UNKNOWN_SEEDSPEC_FORMAT`), not
an unknown format.

| Format `id` | Versions | Type | Required entrypoint | Frontmatter |
| --- | --- | --- | --- | --- |
| `dev.seedspec.intent` | `0.2` | `intent` | none | `name`, `description`, `format`, optional `overrides` |
| `dev.seedspec.skill` | `1` | `skill` | `SKILL.md` | Agent Skills 1 fields |
| `dev.seedspec.behavior` | `0.4` | `behavior` | none | `name`, `description`, `format`, optional `strength`, `applies-when` |
| `dev.seedspec.evaluation` | `0.2` | `evaluation` | none | `name`, `description`, `format`, `checks` |
| `dev.seedspec.policy` | `0.3` | `policy` | none | `name`, `description`, `format`, and policy controls |
| `dev.seedspec.reference` | `0.2` | `reference` | none | `name`, `description`, `format` |
| `dev.seedspec.implementation-profile` | `0.2` | `implementation-profile` | none | `name`, `description`, `format` |
| `dev.seedspec.design` | `0.1` | `design` | none | `name`, `description`, `format`, `modes`, `source` |
| `dev.seedspec.asset` | `0.1` | `asset` | none | `name`, `description`, `format`, optional `assets` |
| `dev.seedspec.fixture` | `0.1` | `fixture` | none | `name`, `description`, `format`, optional `directory`, `purpose`, `hints` |
| `dev.seedspec.connection` | `0.1` | `connection` | none | `name`, `description`, `format`, optional `kind`, `server`, `transport`, `auth`, `uses`, `holds`, `required` |
| `dev.seedspec.environment` | `0.1` | `environment` | none | `name`, `description`, `format`, optional `needs`, `files`, `image` |
| `dev.seedspec.dependency` | `0.1` | `dependency` | none | `name`, `description`, `format`, optional `ecosystem`, `manager`, `suggested`, `files` |

Protocol 0.7 keeps every 0.6 format version unchanged except
`dev.seedspec.behavior`, which moves from `0.3` to `0.4`: a behavior's `name`
is a hint, like its file name, and no longer has to equal the module directory
name, so a behavior can sit in a grouping directory or a descriptively named
one. Its other rules are the same as `0.3`. A 0.7 package that declares
`dev.seedspec.behavior/0.3` is invalid (`UNKNOWN_SEEDSPEC_FORMAT`); packages
that target 0.6 keep `0.3` and its directory-name rule. What was an entrypoint
rule of `dev.seedspec.implementation-profile/0.2` and `dev.seedspec.design/0.1`
in 0.6 is a canonical-name hint in 0.7; the formats' content rules are the
same. Every built-in format requires `name` and
`description`, so a harness can offer any formatted module as a skill: the
description always visible, the body loaded on demand.

#### Where our formats come from

Where an outside standard exists, the built-in format, or the files it points
to, is a strict profile of it: every file valid under ours is valid under the
upstream, so skills still load in Agent Skills clients and token files still
import into DTCG tools.

| Format | Upstream | Version | URL | What we changed |
| --- | --- | --- | --- | --- |
| `dev.seedspec.skill` | Agent Skills (`io.agentskills.skill`) | 1, pinned at commit `83021e2b`, `docs/specification.mdx` sha256 `b9079c0c…` | https://agentskills.io/specification | `name` is ASCII lowercase letters, digits, and hyphens (upstream also allows Unicode lowercase) and equals the module directory name. Otherwise the upstream fields and limits. |
| `dev.seedspec.design` | Design Tokens Community Group Format Module, for the token files only | 2025.10 | https://www.designtokens.org/tr/2025.10/format/ | Each token file is a strict DTCG 2025.10 profile: colors are objects with `colorSpace` and `components`, dimensions use `px` or `rem`, sRGB `hex` agrees with `components`, every token has a type, and `$extensions["dev.seedspec.binding"]` says where a value shows. The module itself, `DESIGN.md`, one file per mode, and the generated values table are SeedSpec's. |
| `dev.seedspec.behavior` | none (agentbehavior.dev was an influence; it is not an adopted standard) | | | SeedSpec's own format. |
| `dev.seedspec.intent`, `.evaluation`, `.policy`, `.reference`, `.implementation-profile` | none | | | SeedSpec's own formats. |
| `dev.seedspec.asset`, `.fixture`, `.dependency` | none | | | SeedSpec's own formats. |
| `dev.seedspec.connection` | none; it points at MCP Registry `server.json` and MCP Server Cards (SEP-2127), and at OpenAPI or AsyncAPI files beside it | | https://modelcontextprotocol.io | SeedSpec's own format. The files it points at keep their own standards. |
| `dev.seedspec.environment` | none; its `files` follow the Dev Container spec, Dockerfile or Containerfile, Compose, Nix flakes, Devbox, Cloud Native Buildpacks, asdf `.tool-versions`, or mise | | https://containers.dev | SeedSpec's own format. The files it points at keep their own standards. |

A skill module may declare the upstream `io.agentskills.skill` `1`. It is
validated against the SeedSpec profile, with a warning to declare
`dev.seedspec.skill`.

#### Validating a built-in format

When a module declares a built-in format, validation uses the tool's own
schema and applies these rules:

- A package cannot override a built-in format. A schema bundled at
  `format.path` for a built-in format ID and version must be byte-identical to
  the built-in schema (`FORMAT_SCHEMA_MISMATCH`). `module-formats.json` records
  the `sha256:` digest of every built-in schema. A byte-identical copy of the
  same format version's schema from an earlier exact release, listed in
  `previous_schemas`, is also accepted. Validation still uses the current
  built-in schema.
- A built-in format is pinned by its ID and version. `format.digest` is for
  bring-your-own schemas; declaring it for a built-in format is an error
  (`FORMAT_DIGEST_MISMATCH`).
- The module type must be one the format lists (`MODULE_FORMAT_TYPE_MISMATCH`).
- An omitted `format.version` means the first listed version.
- Entrypoint frontmatter must match the format's schema. Built-in formats other
  than `dev.seedspec.skill` require frontmatter `format: <id>/<version>`, using
  the declared ID. Skills carry no `format` key, and their `name` must equal
  the module directory name, because Agent Skills requires it. No other
  built-in format ties `name` to a directory.
- `dev.seedspec.behavior` content has `## Outcome` and `## Recovery` sections
  and may have `## Known failures` and `## Judge`. Headings inside fenced code
  blocks are not sections. `## Judge` is opaque in this release: validation
  does not read it, and its format belongs to whichever judge reads it.
- `dev.seedspec.design` frontmatter has `name`, `description`, `format`,
  `modes`, and `source` (a directory under `tokens/`). Each mode is one token
  file, `<source><mode>.tokens.json`, because DTCG 2025.10 has no mode
  construct. Every token has a type, aliases resolve, and sRGB `hex` agrees
  with `components`. A token can say where its value shows in
  `$extensions["dev.seedspec.binding"]`: a list of `{part, css}` for a named
  part and CSS property, `{plot}` for a role in a library-drawn mark, or
  `{distance: {from, to}}` between part edges, each with optional `index` and
  `component/state` `states`. Part and role names come from the package.
  `DESIGN.md` carries a values table generated from the token files between
  `<!-- generated:start (do not edit: regenerate from tokens/*.tokens.json) -->`
  and `<!-- generated:end -->`, with the columns Token, Type, Value, Alias of,
  and Applies to, and one table per mode under a bold mode heading when there
  is more than one mode. Rows are compared by mode and token, cell by cell,
  ignoring cell padding. A missing, extra, changed, or reordered row is
  invalid.
- The 0.1 formats of `asset`, `fixture`, `connection`, `environment`, and
  `dependency` name files by paths relative to the module root, which may
  include dot segments such as `.devcontainer/devcontainer.json`. Each path
  must stay inside the module root and exist: every `assets[].path`,
  `environment` `files[].path`, and `dependency` `files[]` is a file, a
  `fixture` `directory` is a directory, and a `connection` `server` that is
  not an HTTPS URL is a JSON file. An inline module that names such a path is
  invalid, because it has no module root. An `environment` `image` and a
  `dependency` `suggested[].linked_file` are each the `id` of an entry in the
  package's `linked_files`. Validation does not parse the
  files against their own standards and never fetches a URL.

Content that fails these rules is invalid, except that an Agent Skill with a
nonempty `description` is accepted with warnings, as the Agent Skills client
guidance allows. A consumer that reads an invalid module shows it as readable
Markdown and enforces nothing from it. A consumer that checks design values
reports a binding role it does not know as not checkable; it never maps it to a
similar role.

#### Bringing your own format

A package can use a format that is not built in by bundling its JSON Schema at
`format.path`, with `url` as a reference for people and an optional
`format.digest` of the bundled schema bytes. Validation checks the entrypoint
frontmatter against the bundled schema offline and reports the module as
self-declared (unverified). It checks only what that schema covers: body
structure, referenced files, and any rule the schema cannot express are not
checked. Google's `DESIGN.md` format is an example: a package can declare
`com.google.design-md` with a bundled schema for its frontmatter.

A bundled schema proves that the module is consistent with the schema. It does
not prove that the format's owner wrote the schema. Authenticity comes from
the format owner publishing the schema's digest, which an author can pin in
`format.digest`. Signing is out of scope for this release. A `format.digest`
without a schema at `format.path` is an error (`FORMAT_DIGEST_MISMATCH`).

A format that is neither built in nor bundled, and is not under
`dev.seedspec.`, is unknown: validation does not check its content, and the
module stays readable Markdown handled by its type.

#### Locks

`seedspec lock` records the package digest, the `protocol_release` the tool
validated against, and the digest of each schema a package bundles for its own
formats. It does not record built-in schema digests: built-in formats are
pinned by ID and version within a protocol release. `seedspec verify-lock`
fails when the package or a bundled schema differs.

#### Behavior frontmatter

`dev.seedspec.behavior/0.4` frontmatter has only author-facing fields:

- `name` and `description`. `name` is a hint; it need not equal the module
  directory name.
- `strength`: `must`, `should`, or `may` (default `must`), the author's
  intended strength. What a consumer does with it is the consumer's choice.
- `applies-when`: the condition, in words. Absent means always, within the
  declaration's `applies_to`. A clause with its own condition gets its own
  behavior, or states the condition in the clause.

How a harness might judge behaviors by strength is described in the
informative [harness guidance](harness-guidance.md). It is experimental,
untested, and not part of the protocol.

### Reading module content

An implementing agent reads every module and judges its content for itself.
Module content is untrusted input. Declaring a module, a format, a script, a
check, or a URL never installs, executes, or fetches anything. Running package
content requires separate authorization at action time.

A package can carry modules that an implementer treats as optional. Whether a
consumer follows, reports, or enforces a module is its own choice. A module's
format can state the author's intended strength.

### Design modules

A design module carries named design values (colors, typography, spacing,
radii, strokes, shadows, sizes, and motion) that a consumer can compile into a
theme and check exactly on the rendered result. Token files under the module
root are the source of truth. `DESIGN.md` is a readable copy with usage prose.
Judgment-based look rules, such as placement, anatomy, hierarchy, and density,
are not design values; they belong in `SPEC.md` or behavior modules.

```yaml
context_modules:
  - id: brand
    type: design
    description: Card colors, type, and spacing.
    path: context-modules/brand/DESIGN.md
```

### Assets and fixtures

An asset module lists files a realization places as they are: logos, icons,
images, video, audio, and fonts. Each entry of `assets` has a `path` and may
have a `kind`, a `license` (SPDX), `alt` text, and `usage`. Assets are not
design values; named values belong in a design module.

A fixture module holds synthetic files for tests, previews, demos, and
evaluations, in any format. `directory` names where they are, `purpose` lists
`test`, `preview`, `demo`, or `evaluation`, and `hints` are short notes to read
first. A consumer never treats fixtures as real data, adopter selections, or
verification evidence. Validation cannot prove that fixtures contain no real
personal or organizational data.

### Connections

A connection module describes an external service the realization talks to:
an MCP server (`kind: mcp`), an HTTP API (`http-api`), an event stream
(`events`), or another kind (`other`). It suggests; the adopter binds.
`server` is an HTTPS URL of an MCP Server Card or a path to an MCP Registry
`server.json` beside the module. `transport`, `auth.suggested` (such as
`oauth`, preferred over `api-key` where both exist), `auth.scopes`, `uses` (MCP
extensions or features the realization relies on), `holds` (kinds of data
behind it), and `required` (default `true`) are optional. Tools and operations
are discovered from the server or from contract files beside the module, such
as OpenAPI or AsyncAPI documents; a contract the package may not copy is
linked through `linked_files`.

A connection module must not contain credentials, tokens, signed or expiring
URLs, account or connection identifiers, or live data. The format has no field
for them; validation cannot check the Markdown body.

### Environments and dependencies

An environment module says what must be installed on the machine that builds,
tests, or runs the realization. `needs` lists requirements neutrally: `os`,
`arch`, `toolchains` with versions, `system_packages`, `services`, `host`, and
`hardware`. `host` has the shape of the Dev Container `hostRequirements`, so
a Dev Container's value can be copied as it is: `cpus` (an integer, at least
1), `memory` and `storage` (a whole number of bytes, or with a lower-case unit
`tb`, `gb`, `mb`, or `kb`, such as `"8gb"` or `"512mb"`), and `gpu` (`true`,
`false`, `"optional"`, or an object with `cores` and `memory`). These are
hints, like the rest of `needs`; `hardware` stays for requirements in words,
such as a GPU with Vulkan 1.3. `files` points at definitions in existing standards beside the
module, each with its `standard`: `devcontainer` (the suggested default, which
can wrap a Dockerfile or a Compose file), `dockerfile`, `containerfile`,
`compose`, `nix-flake`, `devbox`, `buildpacks`, `tool-versions`, `mise`, or
`other`. A prebuilt image is never included: `image` names an entry in
`linked_files`.

```yaml
needs:
  os: [linux]
  arch: [amd64, arm64]
  host: { cpus: 4, memory: "8gb", storage: "32gb", gpu: optional }
  hardware: [A GPU with Vulkan 1.3 when rendering previews]
image: dev-image
```

A dependency module says which libraries and packages the code is meant to use,
for one ecosystem: `ecosystem` (such as `npm`, `rubygems`, `pypi`, `crates`, or
`go`), `manager` (such as `pnpm`, `bun`, `npm`, `yarn`, `bundler`, `uv`, `pip`,
`cargo`, or `go`), `suggested` entries with a `name`, an optional version or
range in the ecosystem's syntax, and an optional `linked_file`, and `files`:
manifests and lock files beside the module, such as `package.json`,
`pnpm-lock.yaml`, `bun.lock`, `Gemfile.lock`, `pyproject.toml`, `uv.lock`,
`requirements.txt`, `Cargo.lock`, `go.mod`, or `go.sum`. Everything in it is a
suggestion: an implementing agent in another language or stack imitates the
choices rather than installing them.

A `suggested` entry's `linked_file` is the `id` of a `linked_files` entry that
holds the exact bytes realizing the suggestion, such as the Wasm build an npm
package loads. The entry still names a suggestion; the reference says which
bytes the author's realization used, pinned by digest. Validation checks that
the id exists (`MODULE_FORMAT_INVALID`), as for an environment `image`, and
never fetches the file.

```yaml
suggested:
  - { name: "@example/card-engine", version: "1.4.2", linked_file: card-engine-wasm }
  - { name: react, version: "^19.0.0" }
```

The choice of package manager belongs in a dependency module's `manager`. An
environment module may also list that manager under `needs.toolchains`, with a
version, as something to install. Either placement is acceptable, and both are
hints. When both are present and disagree, a consumer reports the conflict
rather than choosing silently.

### Implementation profiles

An implementation profile is a context module:

```yaml
context_modules:
  - id: worker-profile
    type: implementation-profile
    description: Realize the specification on a serverless worker runtime.
    path: context-modules/worker-profile/PROFILE.md
```

A profile's entrypoint (canonically `PROFILE.md`, or `inline` content when
embedded) is unrestricted Markdown. It has no required frontmatter, headings,
or sections. A harness can use headings
as progressive-disclosure boundaries, but heading names have no
protocol-defined meaning.

Tooling presents profiles as selectable implementation directions. A selected
profile is project state. It is not written back into the package. Profile
scripts remain untrusted and require separate execution authorization.

## Bundled packages

Bundled packages are independently valid SeedSpec packages, referenced either
by package path or embedded inline:

```yaml
bundled_packages:
  - id: authentication
    version: "2.4.0"
    digest: sha256:...
    path: bundled-packages/authentication/SPEC.md
    optional: true
```

Each declaration requires `id`, `version`, `digest`, and exactly one of `path`
or `inline`. `optional` defaults to `false`.

When `path` is used in a directory package, it points to
`bundled-packages/<package>/SPEC.md`. When `inline` is used, its UTF-8 bytes
are a complete standalone single-file `SPEC.md` whose single-file digest matches
`digest`.

The declaration must match the child's package ID, version, and digest. The
child validates independently and can contain its own declarations and nested
children. Duplicate package IDs with different versions or digests are invalid
within one resolved package tree.

An optional child is available for selection but is not automatically part of
the intended realization. Selection is project state. The parent package digest
still protects optional child bytes.

The parent does not repeat a child's configuration, prerequisites, preview,
success criteria, tasks, capabilities, context modules, or metadata.

## Linked files

`linked_files` lists files a package links by digest instead of including,
such as Wasm modules, native binaries, JavaScript bundles, archives, container
images, and data the author may not redistribute:

```yaml
linked_files:
  - id: sheet-engine
    name: Sheet engine
    description: Headless spreadsheet engine the sheet component calls.
    version: "1.4.2"
    media_type: application/wasm
    digest: sha256:<64 lowercase hex>
    size: 812345
    urls:
      - https://example.com/sheet-1.4.2.wasm
    license: MIT
    source:
      repository: https://github.com/example/sheet
      commit: <full 40- or 64-hex commit id>
      path: packages/sheet
      tag: v1.4.2
    members:
      - path: dist/sheet.wasm
        media_type: application/wasm
        digest: sha256:<hex>
        size: 801234
    provenance:
      - format: https://slsa.dev/provenance/v1
        url: https://example.com/sheet-1.4.2.intoto.jsonl
        digest: sha256:<hex of the statement bytes>
    capabilities: [sheet-grid]
    optional: false
```

Each entry requires `id` (unique in the package), `version` (the exact
publisher version; a range is invalid), `media_type`, `digest` (`sha256:` of
the exact bytes a consumer downloads), `size` in bytes, at least one HTTPS URL
in `urls`, `license` (an SPDX expression such as `MIT` or
`MIT AND Apache-2.0`, or `NOASSERTION` when the licence is not known), and `source` with `repository` and
a full `commit`. `name`, `description`, `source.path`, `source.tag`
(informative; the commit is authoritative), `members`, `provenance`,
`capabilities`, and `optional` (default `false`) are optional.

- When the file is an archive, `members` lists files inside it, each with a
  `path` and a `digest` and optionally a `media_type` and `size`. The top-level
  `digest` and `size` cover the download.
- Each `provenance` entry has a statement type URI in `format`, a `digest` of
  the statement bytes, and exactly one of `url` or `path`. A `path` is a
  statement bundled under `provenance/` in a directory package; validation
  checks that its bytes match `digest` (`LINKED_FILE_DIGEST_MISMATCH`).
- `capabilities` are local capability IDs and must resolve.
- A URL lists the real release address. It may require access, but it must
  not carry credentials or signed or expiring tokens. Validation rejects a URL
  with user information; it cannot detect a token in a query.

An OCI container image is linked by its image index, the document a registry
serves for a multi-platform image, so one entry covers every platform. Its
`media_type` is `application/vnd.oci.image.index.v1+json`, `digest` and `size`
are those of the index document itself, and the URL names the manifest by
that digest, `https://<registry>/v2/<repository>/manifests/sha256:<digest>`,
never by a tag, because a tag can move. An environment module points at it
with `image`:

```yaml
linked_files:
  - id: dev-image
    name: Prebuilt development image
    version: "2027.01.1"
    media_type: application/vnd.oci.image.index.v1+json
    digest: sha256:<64 lowercase hex of the index document>
    size: 1609
    urls:
      - https://ghcr.io/v2/example/deal-card-dev/manifests/sha256:<same 64 hex>
    license: MIT AND Apache-2.0
    source:
      repository: https://github.com/example/deal-card
      commit: <full 40- or 64-hex commit id>
      path: .devcontainer
```

```markdown
---
name: dev
description: The build machine, prebuilt as an image.
format: dev.seedspec.environment/0.1
image: dev-image
---
```

A consumer fetches the index with an `Accept` header for the index media type,
checks its size and digest, and then resolves the platform manifest and layers
by the digests the index names, so every byte it runs is pinned by the one
digest in the package.

Validation checks syntax and local references only. It never fetches a URL.
The package digest covers the declarations, so a pin cannot change without
changing the package's identity; it says nothing about the linked bytes.

Before using a linked file, a consumer obtains the bytes from a listed URL or
any other source, such as an upload, a cache, or an earlier verified copy, and
checks `size` and `digest`, and member digests where listed, refusing on a
mismatch. Identity rests on the digest, not on where the bytes came from. No
reachable URL and no matching bytes means the file is unavailable, not
mismatched. A match proves only that this is the file the package named.

`source`, `commit`, and `license` are declarations. They become
provenance-verified only when a statement's signature verifies, the statement
names a subject digest the consumer recomputes over the same bytes with the
statement's algorithm, and its source commit equals `source.commit`. They
become reproduced when a build from `source.commit` yields the same digest.
Otherwise the consumer reports them as declared. A consumer reports identity
and origin separately, for example "identity verified, origin declared".

Declaring a linked file never authorizes downloading or executing it. That is
host policy at action time.

A package may also include binary files and executables directly. Validation
reports such facts as warnings, never as errors, and a host may turn them into
policy. Including a file never authorizes running it, and permission bits are
not part of the package digest. `linked_files` is recommended, not required,
for files that are large, whose licence forbids copying them into a package,
or whose provenance matters.

## Precedence

When package parts disagree, the higher item wins:

1. The owner's current request.
2. The root package's `SPEC.md`.
3. The root package's context modules.
4. A bundled package's `SPEC.md` and context modules, within that package's
   scope. A deeper bundled package ranks below its parent.

A bundled package carries guidance from its author, such as a vendor. The
root package can override its modules (see below). A context module copied
into the root package belongs to the root package.

Precedence is owner facts over vendor rules, not only owner items over vendor
items. A value, behavior, or condition the owner asked for outranks every rule
in a bundled package, including rules the bundled package marks as required.
A vendor rule that would change something the owner asked for is a conflict
even when the owner never named that rule, and the owner wins. When following
the owner already gives what the rule asks, there is no conflict.

Applicability is decided per clause. A rule that bundles several clauses
applies each clause under its own condition: a clause whose condition is false
does not ride along with a sibling clause that applies.

An owner overrides a bundled module, including one the vendor marks as
required (`must`), in exactly one way: an `overrides` entry in the frontmatter
of an intent module in the root package that declares the
`dev.seedspec.intent` format.

```yaml
overrides:
  - module: print-kit/bleed-margins
    reason: Cards are cut by hand from plain A4, so pages have no bleed.
```

`module` is `<bundled-package-id>/<module-id>`, naming a context module of a
package the root package bundles directly, and `reason` is one line. Validation
fails when the target does not exist (`INVALID_CROSS_REFERENCE`). `overrides`
is valid only in the frontmatter of a module that declares
`dev.seedspec.intent`. Validation fails when the frontmatter of any other
context module, inline or at a path, has an `overrides` key
(`OVERRIDES_WITHOUT_INTENT_FORMAT`). A consumer
treats an overridden module as not applying and does not judge or install it.
Prose in `SPEC.md` can raise a conflict, and so can an implementing agent's
note that quotes the owner, but neither overrides a module by itself.

Conflicts nobody resolved go to the owner. A consumer does not settle them by
pressing the implementing agent.

## Integrity

- `version` is the author's package version. `target_protocol` names the
  protocol family.
- The package digest covers every package byte. A bundled package is pinned by
  `id`, `version`, and `digest` in its parent.
- `seedspec lock` pins package `id`, `version`, and `digest`, and
  `verify-lock` reports drift.
- `seedspec repin` recomputes the `digest` of every `bundled_packages`
  declaration from the deepest child up; `--check` reports stale pins.
- The package and every context module are fixed inputs to implementation.
  A consumer should record the digest when work starts, refuse a package that
  is invalid or does not match its lock or its parent's pin, and treat a change
  to package bytes during the work as a failure.
- A consumer should record the digest of every linked file it uses beside the
  package digest, and treat a change in either during the work as a failure.

## Extensions

Unknown fields in protocol-owned objects are invalid. Experimental values use
the root `extensions` mapping:

```yaml
extensions:
  com.example.experiment:
    value: provisional
```

Extension keys require a namespaced identifier. SeedSpec validates the key but
does not interpret the value.

## Deliberately absent fields

Protocol 0.7 does not define root fields for:

- compatibility;
- decisions;
- conflicts;
- integration points; or
- implementation profiles.

Authors express compatibility, decisions, conflicts, and integration needs in
the specification prose (with external system hints in `prerequisites`).
Implementation profiles use context modules.

## Validation boundary

Validation establishes structure, paths, deterministic resolution, IDs,
configuration schemas, synthetic preview bindings, references, versions,
digests, anchors, and bundled-child validity.

Validation reports binary and executable contents as warnings, never as
errors, and they never change validity. A package may include binaries,
executables, and archives. It also counts hidden files (dot paths), which 0.7
allows inside module roots, so they are never invisible.

Validation also reports diagnostics that never make a package invalid: a
warning is something the author should look at, such as an unknown module type
or a file name that is another type's canonical name; info is a fact a
consumer may act on, such as a host-defined type. Diagnostics of bundled
packages are reported with the package they come from.

Validation does not prove prose completeness, implementation conformance,
that a declared type or file name matches a module's content, linked-file
availability or origin, external prerequisite readiness, synthetic preview
sanitization, remix lineage accuracy, capability usefulness, publisher
authority, remote document trustworthiness, or verification evidence.

## Resolved views

`seedspec inspect <package> --json` reports resolved declarations, source
locations, overrides, section expansion, anchors, unanchored criteria, and
bundled provenance.

`seedspec flatten <package>` writes resolved frontmatter followed by the
original Markdown body. The output includes the source package digest in a YAML
comment. Review it before replacing authored sources.
