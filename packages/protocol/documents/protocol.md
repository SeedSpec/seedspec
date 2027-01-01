# SeedSpec Protocol 0.6

Status: experimental

Protocol 0.6 packages authored specification prose with a small set of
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
target_protocol: "0.6"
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
follows: `"0.6"` or the previous family, `"0.5"`. A 0.6 runtime validates a
`"0.5"` package under 0.5 rules: it rejects the `design` type and does not
check module content against formats. When absent, the installed runtime still
supplies the exact schema and its own family's rules. The exact release is an installed-runtime identity, not a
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

Protocol 0.6 does not define `provides` and `requires` capability sides or a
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
`inline`. Supported types are:

```text
intent
skill
behavior
evaluation
policy
reference
implementation-profile
design
```

The type picks the handler a consumer uses and the Markdown fallback. Showing,
loading, and listing a module need only its type. Compiling or enforcing it,
such as policy controls, evaluation commands, design themes, or behavior
judging, needs a known format whose content is valid. Every module remains
readable Markdown: a consumer that does not handle a type, or does not know or
cannot validate a declared format, presents the module as ordinary Markdown
and enforces nothing from it.

When `path` is used, it points directly to a Markdown entrypoint under
`context-modules/` in a directory package. Its parent directory is the module
root. Skill modules use `SKILL.md`. Implementation profiles use `PROFILE.md`.
Design modules use `DESIGN.md`. Other types can use any Markdown filename.
Files a module needs, such as data, references, or token files, sit under its
module root.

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

The protocol release ships one standard format for each module type, with a
JSON Schema for each, listed in `module-formats.json`. Authors are expected to
use them. Built-in formats are named `dev.seedspec.<type>`. A `dev.seedspec.`
ID or version that is not listed is an error (`UNKNOWN_SEEDSPEC_FORMAT`), not
an unknown format.

| Format `id` | Versions | Type | Entrypoint | Frontmatter |
| --- | --- | --- | --- | --- |
| `dev.seedspec.intent` | `0.2` | `intent` | any Markdown | `name`, `description`, `format`, optional `overrides` |
| `dev.seedspec.skill` | `1` | `skill` | `SKILL.md` | Agent Skills 1 fields |
| `dev.seedspec.behavior` | `0.3` | `behavior` | `BEHAVIOR.md` | `name`, `description`, `format`, optional `strength`, `applies-when` |
| `dev.seedspec.evaluation` | `0.2` | `evaluation` | any Markdown | `name`, `description`, `format`, `checks` |
| `dev.seedspec.policy` | `0.3` | `policy` | any Markdown | `name`, `description`, `format`, and policy controls |
| `dev.seedspec.reference` | `0.2` | `reference` | any Markdown | `name`, `description`, `format` |
| `dev.seedspec.implementation-profile` | `0.2` | `implementation-profile` | `PROFILE.md` | `name`, `description`, `format` |
| `dev.seedspec.design` | `0.1` | `design` | `DESIGN.md` | `name`, `description`, `format`, `modes`, `source` |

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
  same format version's schema from an earlier exact release of the same
  family, listed in `previous_schemas`, is also accepted. Validation still
  uses the current built-in schema.
- A built-in format is pinned by its ID and version. `format.digest` is for
  bring-your-own schemas; declaring it for a built-in format is an error
  (`FORMAT_DIGEST_MISMATCH`).
- The module type must be one the format lists (`MODULE_FORMAT_TYPE_MISMATCH`).
- An omitted `format.version` means the first listed version.
- Entrypoint frontmatter must match the format's schema. Built-in formats other
  than `dev.seedspec.skill` require frontmatter `format: <id>/<version>`, using
  the declared ID. Skills carry no `format` key, and their `name` must equal
  the module directory name.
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

`dev.seedspec.behavior/0.3` frontmatter has only author-facing fields:

- `name` and `description`.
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

### Implementation profiles

An implementation profile is a context module:

```yaml
context_modules:
  - id: worker-profile
    type: implementation-profile
    description: Realize the specification on a serverless worker runtime.
    path: context-modules/worker-profile/PROFILE.md
```

`PROFILE.md` (or `inline` content when embedded) is unrestricted Markdown. It
has no required frontmatter, headings, or sections. A harness can use headings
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

Protocol 0.6 does not define root fields for:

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
executables, and archives.

Validation does not prove prose completeness, implementation conformance,
external prerequisite readiness, synthetic preview sanitization, remix lineage
accuracy, capability usefulness, publisher authority, remote document
trustworthiness, or verification evidence.

## Resolved views

`seedspec inspect <package> --json` reports resolved declarations, source
locations, overrides, section expansion, anchors, unanchored criteria, and
bundled provenance.

`seedspec flatten <package>` writes resolved frontmatter followed by the
original Markdown body. The output includes the source package digest in a YAML
comment. Review it before replacing authored sources.
