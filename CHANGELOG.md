# SeedSpec changelog

This changelog records public protocol-bundle and first-party tooling changes.
The protocol family, schema package, conformance suite, runtime, and CLI retain
distinct identities but use one coordinated first-party release version; see
[versioning](docs/versioning.md).

## 0.7.0 — Unreleased (draft)

| Surface | Version |
| --- | --- |
| Protocol family | `0.7` |
| Exact protocol release / `@seedspec/protocol` | `0.7.0` |
| Conformance suite | `0.7.0` |
| `@seedspec/runtime` | `0.7.0` |
| `@seedspec/cli` | `0.7.0` |

Experimental draft of Protocol 0.7. Not released: no tag, no npm publish, no
site sync. Everything here can still change.

### Module types are hints

- The declared type and the entrypoint file name are the author's hints; a
  consumer judges the content. `docs/protocol.md` says so.
- `context_modules[].type` accepts any identifier. A dotted type such as
  `canvasview.template` is host-defined and reported as info
  (`HOST_MODULE_TYPE`). Any other type that is not built in is read as
  Markdown with a warning (`UNKNOWN_MODULE_TYPE`) that names the closest
  built-in type, so `behaviour` still surfaces as a likely typo. Neither is an
  error. A host-defined or unknown type cannot declare a built-in format.
- Each built-in type has a canonical file name, singular for one thing and
  plural for a set read together. Both forms validate. `EVAL.md` stays
  accepted. `module-formats.json` lists them as `canonical_names`.
- `SKILL.md` stays required for skill modules, because Agent Skills fixes it.
  `DESIGN.md` and `PROFILE.md` are no longer required: nothing in the design
  or profile formats depends on the file name.
- A file name that is another type's canonical name validates with a warning
  (`MODULE_FILE_NAME_HINT`). Only built-in types get it: a host-defined or
  unknown type has no canonical name to compare with.
- A built-in format declared for a type it does not list is still invalid
  (`MODULE_FORMAT_TYPE_MISMATCH`). When the type is close to the format's
  type, the error asks, for example, "Did you mean connection?".

### New types and formats

- Add the `asset`, `fixture`, `connection`, `environment`, and `dependency`
  types, with built-in formats `dev.seedspec.asset`, `.fixture`,
  `.connection`, `.environment`, and `.dependency` at version `0.1`. Each
  requires `name`, `description`, and `format` and keeps its optional fields
  small. Validation checks that the local files each format names exist under
  the module root, that a connection `server.json` parses, and that an
  environment `image` is a `linked_files` id. It never fetches.
- `dev.seedspec.behavior` moves to `0.4`. A behavior's `name` is a hint and no
  longer has to equal the module directory name, so behaviors work in
  grouping directories and descriptively named ones. Nothing else changed.
  0.7 packages that declare `0.3` are invalid (`UNKNOWN_SEEDSPEC_FORMAT`, with
  a detail naming `0.4`); 0.6 packages keep `0.3` and its rule. Skills keep the
  rule, because Agent Skills requires it.
- Every other 0.6 format version is unchanged. `previous_schemas` adds the
  0.6.2 and 0.6.3 copies, and may now list earlier releases of an earlier
  family.

- `dev.seedspec.environment/0.1` `needs.host` mirrors the Dev Container
  `hostRequirements` (commit d424cc15): `cpus` (integer, at least 1),
  `memory` and `storage` (`^\d+([tgmk]b)?$`, such as `"8gb"`), and `gpu`
  (`true`, `false`, `"optional"`, or `{cores, memory}`). They are hints; the
  free-form `needs.hardware` strings stay.
- `docs/protocol.md` shows an OCI image index as a `linked_files` entry,
  linked by the index digest (never a tag) and named by `environment.image`.
  `linked_files[].license` already accepted `NOASSERTION` and expressions
  such as `MIT AND Apache-2.0`; its description now says so.

- A `dev.seedspec.dependency/0.1` `suggested` entry may carry `linked_file`,
  the id of the root `linked_files` entry holding the exact bytes that realize
  it (such as an npm package's Wasm build). Validation checks the id as it
  checks an environment `image` (`MODULE_FORMAT_INVALID`).

### Dot paths in module roots

- A module root may hold dot paths, such as
  `context-modules/dev-env/.devcontainer/devcontainer.json`, and the new
  formats' paths may name them. Dot paths stay invalid at the package root,
  directly under `context-modules/` or a grouping directory, and under
  `bundled-packages/` except inside a bundled child's own module roots
  (`UNSAFE_PACKAGE_CONTENT`). Symbolic links stay invalid. 0.6 and 0.5
  packages allow no dot paths, as before.

### Linked files

- Add root `linked_files`: files a package links by `sha256:` digest, size,
  HTTPS URLs, licence, and source commit instead of including them, with
  optional archive `members`, `provenance` statements, `capabilities`, and
  `optional`. The shape is the interim
  `extensions["canvasview.template"].linked_files` list, moved to the root.
- Validation checks syntax, unique ids, local capability references, and the
  digest of a provenance statement bundled under `provenance/`
  (`LINKED_FILE_DIGEST_MISMATCH`). It never fetches a URL. A version range
  and a URL with user information are invalid.

### Earlier families

- 0.7 tooling validates `"0.6"` packages under 0.6 rules with the exact 0.6.3
  schemas, which ship unchanged in `schemas/v0.6/`, and `"0.5"` packages under
  0.5 rules. Neither gets the new diagnostics. `acceptedProtocolFamilies` and
  `familySchemaDirectory()` are exported from `@seedspec/protocol`.
- `docs/versioning.md` now says a runtime accepts the earlier families its
  release lists, and a family leaves only after a one-family deprecation
  notice. It adds "Migrating from 0.6 to 0.7".

### Runtime and CLI

- A validation record carries `diagnostics` (`level`, `code`, `module`,
  `message`). `collectDiagnostics()` gathers them across bundled packages and
  `formatDiagnostics()` renders them. `seedspec validate` prints them after the
  module formats; they never change the exit code.
- Conformance cases may list the exact `warnings` and `info` codes a package
  tree reports.
- The content report counts hidden files: `Hidden files (dot paths): 2`, and
  `--verbose` lists each with its size and module. `inspect --json` adds
  `hidden_files`, `hidden`, and a `CONTAINS_HIDDEN_FILES` warning. It never
  changes validity.
- `seedspec repin` re-pins children whose module roots hold dot paths, and
  `seedspec module sync` does not look inside dot paths for entrypoints.
- The `seedspec` skill's type list and `references/module-types.md` cover the
  five new types, with what each usually holds and how to use it, and read the
  built-in types from `canonical_names`. `module list --type` accepts them
  (and `dependencies`), plus host-defined types such as
  `canvasview.template`.

### Conformance

- Add 45 cases: the five new formats (one valid package, eight invalid), file
  name hints and the mismatch warning, no hint for host or unknown types, a
  type typo with a built-in format, the required `SKILL.md`, host and unknown
  types, behavior names as hints and `0.3` refused under 0.7, five dot-path
  cases, three `needs.host` cases, two dependency `linked_file` cases, seven
  `linked_files` cases, mixed families, a 0.7 package with a 0.6.3 schema
  copy, and eight cases that 0.6 packages keep 0.6 rules.
- `reject-design-entrypoint` now targets `"0.6"`, the family whose rule it
  tests.
## 0.6.4 — Unreleased

Experimental. Tooling only: no field, type, format version, or validity
changes, and every package keeps its digest. `seedspec install` is removed.

### The SeedSpec skill

- `seedspec skill install --seedspec` installs `seedspec`, a static skill
  shipped in the CLI that tells an agent how to use a SeedSpec package:
  `SPEC.md` is the authority; the structure pattern; precedence and owner
  overrides; that type and file name are the author's hints; what each
  module type usually holds, stated as expectations, not rules; a working
  order; the CLI toolbox with example commands; how to install the package's
  own skill modules; the untrusted-content rule; and a pointer to
  `seedspec-engineer`. It names types, never file names.
- `SKILL.md` stays short. `references/module-types.md` has the per-type
  detail and `references/spec-md.md` the `SPEC.md` field guide. Both are
  generated from the release's module type list and formats by
  `npm run skill:seedspec`; a test fails when the shipped files drift.
- `seedspec skill` prints it. It replaces the `implement-seedspec` skill,
  whose rules (run `seedspec check`; your own judgment is not evidence) it
  carries.

### Installing skills

- `seedspec skill install <package> <module>...` copies only the skill
  modules you name. A bundled skill is `<bundled-package>/<module>` and keeps
  its package id prefix. Other module types are refused, as are skills the
  owner overrides (with the owner's reason) and skills in optional bundled
  packages that `.seedspec/project.yaml` does not enable. With no module
  named, it lists the package's skill modules and writes nothing.
- `--all-skills` installs every allowed skill module after printing the
  count and the list; it asks on a terminal and needs `--yes` elsewhere.
- Installs are additive. `seedspec skill list`, `verify`, `sync`, and
  `remove` work from `.seedspec/install-lock.json`; `sync` never deletes, and
  `remove` deletes only what it names (asking on a terminal; `--all` needs
  `--yes` off one). `seedspec skill remove --seedspec` removes the
  `seedspec` skill.
- No command writes a skill for a behavior, reference, design, intent,
  evaluation, policy, or implementation-profile module any more: a package
  can carry hundreds of them, and the agent reads them in place.

### Removed: `seedspec install`

- `seedspec install`, `install verify`, and `install sync` are removed, with
  no alias. Use `seedspec skill install`, `skill verify`, and `skill sync`.
- A lock written by 0.6.3 or earlier keeps working. Its skill modules are
  refreshed and produce the same bytes. Its generated behavior, reference,
  design, and intent skills stay on disk and in the lock; `skill verify` and
  `skill sync` list each as no longer produced, with the
  `seedspec skill remove <package> <skill>` command that removes it.

### Navigating modules

- Add `seedspec module list <package> [--type <type>] [--stage <stage>]`:
  every context module, bundled ones included, grouped by type with counts,
  with ref, path, format, stages, and description.
- Add `seedspec module show <package> <module>`: the module's declaration,
  the files beside its entrypoint, and the entrypoint Markdown.
- Add `seedspec module verify <package> [<module>]`: the package digest and
  each module's format status.
- `seedspec modules sync` is now `seedspec module sync`; `modules` keeps
  working as an alias.
- The runtime exports `listModules`, `showModule`, `verifyModules`,
  `collectModules`, `moduleTypeFromWord`, `MODULE_TYPES`, `planSkills`,
  `packageSkills`, `installSkills`, `listPackageSkills`,
  `listInstalledSkills`, `removeSkills`, `syncSkills`, `verifySkills`,
  `installSeedSpecSkill`, `removeSeedSpecSkill`, and their formatters.
  `installPackage`, `planInstall`, `syncInstall`, `verifyInstall`, and
  `formatInstall` are removed.

## 0.6.3 — 2027-01-01

| Surface | Version |
| --- | --- |
| Protocol family | `0.6` |
| Exact protocol release / `@seedspec/protocol` | `0.6.3` |
| Conformance suite | `0.6.3` |
| `@seedspec/runtime` | `0.6.3` |
| `@seedspec/cli` | `0.6.3` |

Experimental. Patch release of Protocol 0.6: tooling only. No field, type,
format version, or validity changes; every package valid under 0.6.2 stays
valid with the same digest.

### Content warnings

- `validate`, `check`, and `inspect` report what a package contains, by
  content: binary files (a NUL byte or bytes that are not valid UTF-8),
  executables (ELF, Mach-O thin and universal, PE and MZ, WebAssembly, Java
  class files), and archives (zip and jar, tar, gzip, 7z, xz, zstd, bzip2)
  whose contents are not inspected. File names and permission bits are not
  used; the package digest covers paths and bytes only.
- These are warnings and never errors. Binaries and executables may be
  included in packages; a host may turn the warnings into policy. `check`
  keeps them out of `issues`, so its status does not change.
- Default output is one line per category, printed only when nonzero, such as
  `Contains binary files: 3` and `Contains executables: 1`. Text files that
  start with `#!` are source, not executables, and get their own
  informational `Scripts` count.
- `--verbose` on `validate`, `check`, and `inspect` lists each file with its
  path, size, detected kind, and where it sits: a module root, a format file,
  a bundled package, or `package root / unreferenced`. Bundled children are
  scanned with paths relative to the root.
- `docs/security.md` and the `docs/protocol.md` Validation boundary state
  that validation reports binary and executable contents as warnings, never
  as errors, and that packages may include binaries.
- `inspect --json` and `check --json` always carry the full list in
  `contents`. The runtime exports `scanPackageContents`, `classifyContent`,
  `contentWarnings`, and `formatContents`.

### Syncing context module entries

- Add `seedspec modules sync <package> [--write] [--allow-todo] [--json]`.
  It finds module entrypoints under `context-modules/`, including grouping
  folders such as `context-modules/behaviors/retry/BEHAVIOR.md`, that the
  manifest does not declare, and proposes entries: `id` from the directory
  name, `type` from the file name as a hint, and `description` from the
  entrypoint's frontmatter.
- The names it reads for 0.6 are `INTENT.md`, `SKILL.md`, `BEHAVIOR.md`,
  `EVALUATION.md` and `EVAL.md`, `POLICY.md`, `REFERENCE.md`, `PROFILE.md`,
  and `DESIGN.md` (not for a `"0.5"` target). `ASSETS.md`,
  `CONNECTION.md`, `ENVIRONMENT.md`, and `FIXTURES.md` are reported as not a
  type in 0.6 and never written.
- The default is a dry run that prints a diff. `--write` appends the entries
  to the `context_modules` list in place, in `SPEC.md` frontmatter or
  `seedspec.yaml`, wherever the list lives, keeping every other byte. It
  refuses entries without a frontmatter description unless `--allow-todo`,
  and refuses to write a result that no longer validates when the package
  validated before.
- It never changes or removes an existing entry. It reports entries whose path
  no longer exists and entries whose declared type differs from the file
  name's hint, as warnings. Re-running after `--write` changes nothing.
- `init` prints a pointer to `modules sync` when `context-modules/` already
  holds entrypoints; `init --json` lists them as `unlisted_modules`.

### Exact-release relationship

- Exact schemas are identified under
  `https://seedspec.dev/releases/0.6.3/schemas/`. Every schema's `$id`
  changes, so every built-in schema digest in `module-formats.json` changes.
  No schema changes otherwise.
- A package that bundles a byte-identical copy of a 0.6.0, 0.6.1, or 0.6.2
  built-in schema at `format.path` still validates. Each built-in format now
  lists its 0.6.2 schema in `previous_schemas` after its 0.6.0 and 0.6.1
  schemas. Conformance case `validate-0-6-2-builtin-format-copy` covers the
  0.6.2 copies.
- `docs/protocol.md`, a normative document in the release bundle, gains the
  Validation boundary note above. No other normative text changes.

## 0.6.2 — 2026-12-31

| Surface | Version |
| --- | --- |
| Protocol family | `0.6` |
| Exact protocol release / `@seedspec/protocol` | `0.6.2` |
| Conformance suite | `0.6.2` |
| `@seedspec/runtime` | `0.6.2` |
| `@seedspec/cli` | `0.6.2` |

Experimental. Patch release of Protocol 0.6. No field, type, or format
version changes.

### Overrides outside an intent module

- Validation now fails with `OVERRIDES_WITHOUT_INTENT_FORMAT` when the
  frontmatter of a context module, inline or at a path, has an `overrides`
  key and the module does not declare the built-in `dev.seedspec.intent`
  format. This covers a module of another type, and an intent module that
  declares no format or another format. Before, validation read such a module
  as plain Markdown and ignored the key, so the package validated while the
  vendor module it named stayed in force, even for a target that does not
  exist. The error names the module and gives the `format` declarations to
  add.
- `docs/protocol.md` Precedence states that `overrides` is valid only in a
  module that declares `dev.seedspec.intent`.
- Packages that target Protocol 0.5 keep 0.5 rules and are unaffected.
- Add conformance cases `reject-overrides-without-intent-format`,
  `reject-overrides-in-other-type`, and `validate-overrides-key-in-0-5`.

### CLI

- Add `seedspec repin <package> [--check] [--json]`. It recomputes every
  `bundled_packages` digest pin depth-first, so editing a nested child re-pins
  each parent above it, and rewrites only the `digest:` scalars in place. It
  never changes `id` or `version`, refuses a declaration that does not match
  its child, validates the re-pinned tree before writing, and writes every
  changed file or none. It prints a notice when a digest changes under the same
  version. `--check` writes nothing and exits nonzero on drift.

### Exact-release relationship

- Exact schemas are identified under
  `https://seedspec.dev/releases/0.6.2/schemas/`. Every schema's `$id`
  changes, so every built-in schema digest in `module-formats.json` changes.
  No schema changes otherwise.
- A package that bundles a byte-identical copy of a 0.6.0 or 0.6.1 built-in
  schema at `format.path` still validates. Each built-in format now lists its
  0.6.1 schema in `previous_schemas` beside its 0.6.0 schema. Conformance case
  `validate-0-6-1-builtin-format-copy` covers the 0.6.1 copies.
- The `compatibility` note in `protocol-release.json` no longer says this
  family does not parse previous families. It now says 0.6 tooling also
  validates 0.5 packages under 0.5 rules, and is generated from the
  `target_protocol` values `seedspec.schema.json` accepts. The
  `@seedspec/protocol` README is corrected the same way.

## 0.6.1 — 2026-12-26

| Surface | Version |
| --- | --- |
| Protocol family | `0.6` |
| Exact protocol release / `@seedspec/protocol` | `0.6.1` |
| Conformance suite | `0.6.1` |
| `@seedspec/runtime` | `0.6.1` |
| `@seedspec/cli` | `0.6.1` |

Experimental. Patch release of Protocol 0.6. No field, type, or format
version changes.

### Identifier patterns

- Replace the identifier pattern
  `^[a-z0-9]+(?:[.-][a-z0-9]+(?:-?[a-z0-9]+)*)*$` with
  `^[a-z0-9]+(?:[.-][a-z0-9]+)*$` in `seedspec.schema.json`,
  `module-policy.schema.json`, `module-evaluation.schema.json`, and
  `module-formats.schema.json`, and apply the same change to the
  namespaced-identifier tail and the runtime's `[success:<criterion-id>]`
  scanner. The old pattern backtracked exponentially: `seedspec validate`
  took 11.4 s to reject a 31-character invalid ID. Both patterns accept and
  reject exactly the same strings, so every package that validated under 0.6.0
  validates under 0.6.1 with the same result.
- Add conformance cases for a 160-character invalid identifier
  (`reject-pathological-identifier`) and anchor-like prose with an invalid
  criterion ID (`ignore-pathological-anchor-text`).

### Exact-release relationship

- Exact schemas are identified under
  `https://seedspec.dev/releases/0.6.1/schemas/`. Every schema's `$id`
  changes, so every built-in schema digest in `module-formats.json` changes.
- A package that bundles a byte-identical copy of a 0.6.0 built-in schema at
  `format.path` still validates. Each built-in format records the 0.6.0
  schema's `$id` and digest in `previous_schemas`, and validation accepts a
  copy that matches one. Validation still uses the 0.6.1 built-in schema.
  Conformance case `validate-previous-builtin-format-copy` covers this.

## 0.6.0 — 2026-12-18

| Surface | Version |
| --- | --- |
| Protocol family | `0.6` |
| Exact protocol release / `@seedspec/protocol` | `0.6.0` |
| Conformance suite | `0.6.0` |
| `@seedspec/runtime` | `0.6.0` |
| `@seedspec/cli` | `0.6.0` |

Experimental. Protocol 0.6 adds a `design` context-module type and states how
consumers handle module types, precedence, and package integrity.

### Context modules

- Add the `design` context-module type for named design values. Design modules
  use a `DESIGN.md` entrypoint; token files sit beside it.
- State that the type tells a consumer how to handle a module, and that an
  unhandled type or unknown format remains readable Markdown with nothing
  enforced.
- State that the implementing agent reads module content for itself and that
  declaring a module, format, script, check, or URL never installs, executes,
  or fetches anything.

### Module formats

- Ship one built-in format per module type (`module-formats.json`, with the
  digest of each schema): `dev.seedspec.intent/0.2`, `dev.seedspec.skill/1`
  (strict profile of Agent Skills 1), `dev.seedspec.behavior/0.3`,
  `dev.seedspec.evaluation/0.2`, `dev.seedspec.policy/0.3`,
  `dev.seedspec.reference/0.2`, `dev.seedspec.implementation-profile/0.2`, and
  `dev.seedspec.design/0.1` (token files a strict profile of DTCG 2025.10, one
  per mode, with optional `dev.seedspec.binding` extensions). Intent,
  reference, and implementation-profile frontmatter is `name`, `description`,
  and `format`; intent adds optional `overrides`
  (`{module: <bundled-package-id>/<module-id>, reason}`), and validation
  fails when a target does not exist (`INVALID_CROSS_REFERENCE`). The Agent Skills ID `io.agentskills.skill` is accepted as an
  alias with a warning.
- Reserve format IDs starting with `dev.seedspec.`: an ID or version that is
  not built in is an error (`UNKNOWN_SEEDSPEC_FORMAT`).
- A bundled schema cannot override a built-in format
  (`FORMAT_SCHEMA_MISMATCH`). Formats that are not built in validate offline
  against a schema bundled at `format.path`, checking only what that schema
  covers, and are reported as self-declared (unverified). Add optional
  `format.digest` for bring-your-own schemas (`FORMAT_DIGEST_MISMATCH`).
  Validation never uses the network.
- `lock` records `protocol_release` and the digest of each schema a package
  bundles for its own formats, and `verify-lock` fails when one changes.
  Built-in schemas are pinned by format ID and version, not locked.
- Behaviors have author-facing frontmatter only: `name`, `description`,
  `strength` (`must`, `should`, `may`), and `applies-when`. The body has
  `## Outcome` and `## Recovery`, and may have `## Known failures` and an
  opaque `## Judge`. How a harness might use strength is in the informative,
  experimental harness guidance.
- `validate` checks module content against its declared format, rejects a
  format declared for the wrong type (`MODULE_FORMAT_TYPE_MISMATCH`) or content
  that does not match (`MODULE_FORMAT_INVALID`), and lists each formatted
  module as built-in, self-declared (unverified), or unknown.
- Add `seedspec design-table <DESIGN.md> [--write]` to generate the design
  values table from token files.

### Compatibility

- Accept `target_protocol: "0.5"` and validate such packages under 0.5 rules
  (no `design` type). Add a compatibility policy to the versioning notes.

### Precedence and integrity

- Define precedence: the owner's request, then the root `SPEC.md`, then root
  modules, then bundled packages within their scope. Owner facts outrank
  vendor rules, including required ones and conflicts the owner never named.
  Applicability is decided per clause. An owner overrides a bundled module,
  `must` included, only with an `overrides` entry in a root intent module.
- Collect version, digest, lock, and fixed-input rules in one Integrity
  section.

### `seedspec install`

- Add `seedspec install <package>` to bridge context modules into harnesses
  that load Agent Skills but do not yet support SeedSpec. It validates the
  package first and never runs package content.
- Target harnesses with repeatable `--harness`: `claude-code` writes
  `.claude/skills/`, and `codex` and `agents` write `.agents/skills/`. The
  default is `agents`.
- Copy `skill` modules with their scripts and resources. Skills that
  validation accepts leniently are normalized (name slugged, a flat
  `SKILL.md` copied alone) rather than refused.
- Generate a rules skill for each `behavior` module from `name`,
  `description`, `strength`, `applies-when`, Outcome, Recovery, and Known
  failures, with a look-before-delivering step. A `## Judge` section is never
  copied. Installing a `must` behavior prints a warning that the bridge cannot
  judge it.
- Generate an on-demand skill for each `reference` module and a
  `design-<name>` theme skill for each `design` module, with its `DESIGN.md`
  values table and token files copied as written.
- Install modules from bundled packages with the package id as a skill-name
  prefix and a line saying the owner's decisions and modules take precedence.
  Optional bundled packages are installed only when `.seedspec/project.yaml`
  enables them.
- Install the owner's `intent` modules as one `<package>-decisions` skill. A
  vendor module named in an intent `overrides` entry is not installed and is
  recorded as overridden with the owner's reason. `evaluation`, `policy`, and
  `implementation-profile` modules are not installed; the output lists them
  with the reason.
- Record the package digest, installed bundled packages, harnesses, and each
  installed skill's digest and source package in
  `.seedspec/install-lock.json`. `seedspec install verify` reports a changed
  package and modified or missing skills; `seedspec install sync` reinstalls
  from the recorded sources and removes skills a package no longer produces.
- Refuse to overwrite a skill folder the lock does not record unless `--force`
  is given. `--dry-run` reports the plan without writing.

## 0.5.0 — 2026-12-12

| Surface | Version |
| --- | --- |
| Protocol family | `0.5` |
| Exact protocol release / `@seedspec/protocol` | `0.5.0` |
| Conformance suite | `0.5.0` |
| `@seedspec/runtime` | `0.5.0` |
| `@seedspec/cli` | `0.5.0` |

Experimental. Protocol 0.5 extends the `SPEC.md` package contract with external
prerequisites, structured configuration schemas and synthetic previews,
single-file portable bundles, and remix provenance.

### External prerequisites

- Add optional top-level `prerequisites` subject (`items` or `sections` under
  `prerequisites/`) declaring `id`, `description`, and optional `name`,
  `domain`, `access`, `required`, `when_missing`, and `capabilities`.
- Surface declared prerequisites in `inspect`, `check`, and `preview` without
  probing external systems or storing credentials.

### Single-file portable bundles and CLI file/stdin input

- Allow optional `inline` content mutually exclusive with `path` on
  `context_modules` and `bundled_packages`.
- Accept standalone Markdown spec file paths and `-` (stdin) in `validate`,
  `digest`, `inspect`, `flatten`, and `check`, computing the same `SPEC.md`
  digest across single files, stdin streams, inline bundled children, and
  single-file directories.
- Add `flatten --inline` (and `flattenPackage(..., { inline: true })`) to embed
  eligible file-based context modules and bundled packages into one portable
  `SPEC.md` without silently dropping companion files.

### Structured configuration shapes and synthetic preview

- Extend `configuration` variables to support `type: "object"`, array `items`
  of `object`/`array`, and inline JSON Schema Draft 2020-12 `schema` blocks
  compiled offline with untrusted-regex protection.
- Add optional top-level `preview` (`description`, `configuration`, `data`)
  scoped to synthetic sample inputs and validated against declared
  configuration variables and schemas.
- Validate structured configuration selections in `seedspec project` using the
  same schema validator.

### Remix provenance

- Add optional `metadata.derived_from` accepting a single `{ id, version,
  digest, url? }` coordinate or a nonempty unique list of parent coordinates.

## 0.4.2 — 2026-08-15

| Surface | Version |
| --- | --- |
| Protocol family | `0.4` |
| Exact protocol release / `@seedspec/protocol` | `0.4.2` |
| Conformance suite | `0.4.2` |
| `@seedspec/runtime` | `0.4.2` |
| `@seedspec/cli` | `0.4.2` |

Experimental. Same family as the Protocol 0.4 package contract. Pin this exact
release for applications.

### Package digest

- Define path ordering, byte framing, per-file hashing, and aggregate hashing
  for interoperable package digests.
- Add a fixed digest vector to the conformance suite.

### Operation conformance

- Add an `inspect` case that compares resolved declarations and authored
  provenance.
- Require flatten cases to preserve the resolved manifest, original Markdown
  body, and source-digest comment.

## 0.4.1 — 2026-08-14

| Surface | Version |
| --- | --- |
| Protocol family | `0.4` |
| Exact protocol release / `@seedspec/protocol` | `0.4.1` |
| Conformance suite | `0.4.1` |
| `@seedspec/runtime` | `0.4.1` |
| `@seedspec/cli` | `0.4.1` |

Experimental. Same family as the Protocol 0.4 package contract. Pin this exact
release for applications. Revalidate packages authored against an earlier 0.4
runtime.

### Package surface

- Keep the repository to protocol, schemas, conformance, runtime, CLI, and
  documentation. Authoring evals, examples, and harness residue are not part of
  this release.
- Ship language, protocol, and operations as the normative document set.
- Add flatten-then-validate conformance cases. Flattened output must remain a
  valid standalone package. The suite does not lock flattened bytes.
- Record the exact release as installed-runtime identity. Validation establishes
  structural validity. It does not prove conformance of a realization.

### Exact-release relationship

- Status remains `experimental`. `0.4.x` patches can change accepted structure.
- Exact schemas are identified under
  `https://seedspec.dev/releases/0.4.1/schemas/`. The family alias is
  `https://seedspec.dev/schemas/v0.4/`.

## 0.4.0 — 2026-08-13

| Surface | Version |
| --- | --- |
| Protocol family | `0.4` |
| Exact protocol release / `@seedspec/protocol` | `0.4.0` |
| Conformance suite | `0.4.0` |
| `@seedspec/runtime` | `0.4.0` |
| `@seedspec/cli` | `0.4.0` |

Experimental. Protocol 0.4 resets the package contract around `SPEC.md`. The
0.4 runtime does not parse Protocol 0.3 packages. Reauthor older packages;
there is no compatibility parser or automatic migration.

### Package contract

- Require `SPEC.md` with `id`, `name`, and `version`. `kind` is an optional
  presentation hint and does not impose kind-specific schemas.
- Accept optional root `seedspec.yaml` as a base manifest. Frontmatter has
  final authority. Maps merge recursively; arrays and scalars replace.
- Keep configuration, success criteria, tasks, capabilities, context modules,
  bundled packages, and namespaced `extensions`.
- Connect specification prose to criteria with `[success:<criterion-id>]`.
  Unknown anchors are invalid. Unanchored criteria warn.
- Treat implementation profiles as context modules with `PROFILE.md`.
- Pin bundled children by `id`, `version`, digest, and path. Optional children
  are selectable project state and do not change the parent digest.

### Runtime tooling

These commands use the 0.4 package structure. They are not protocol
conformance operations.

- Add `seedspec check` for claim coverage and independent evidence. Trusted
  runners are `tool`, `independent-agent`, and `human`. Implementing-agent
  evidence cannot certify verification. Package files are never executed.
- Add `seedspec lock`, `verify-lock`, and `get` for digest-pinned copies.
- Add `seedspec preview` for a local authoring view of the same report.
- Add `seedspec init` for a minimum `SPEC.md`.
- Add `seedspec skill` for the thin consumer implementation skill.
- Add `seedspec project` for an implementation receipt at
  `.seedspec/project.yaml` in the workspace: package path and digest,
  configuration, profile, and optional bundled children. The file is refused
  inside the package root.

### Removed from the 0.4 core

Protocol 0.4 does not define root fields for compatibility, decisions,
conflicts, integration points, capability `provides`/`requires`, or
verification state on the package. Guided authoring, context import, search,
doctor, and the previous bundled authoring skills are not 0.4 operations.

### Exact-release relationship

- Status remains `experimental`. Alpha `0.4.x` patches can change accepted
  structure. Revalidate packages after a runtime update.
- Exact schemas are identified under
  `https://seedspec.dev/releases/0.4.0/schemas/`. The family alias is
  `https://seedspec.dev/schemas/v0.4/`.

## 0.3.1 — 2026-08-04

| Surface | Version |
| --- | --- |
| Protocol family | `0.3` |
| Exact protocol release / `@seedspec/protocol` | `0.3.1` |
| Conformance suite | `0.3.1` |
| `@seedspec/runtime` | `0.3.1` |
| `@seedspec/cli` | `0.3.1` |

SeedSpec 0.3.1 keeps the Protocol 0.3 package vocabulary and establishes the
basic agent-guided authoring baseline before local web authoring begins.

### Agent-guided authoring

- Add default, deep, and minimal shaping modes. Default shaping starts with a
  kind-aware lens and asks whether the author wants recommended defaults or
  deeper discovery.
- Add version-matched requirements and composition guidance without turning
  generic checklists into package requirements.
- Add opaque clarification candidates for consequential product ambiguity,
  explicit author dispositions, and proposal-bound application of accepted
  meaning.
- Add frozen clarification probes with content-addressed preparation,
  pre-execution verification, retained evidence, and failure quarantine.
- Serialize authoring mutations with revision checks and a workspace lock.
  Return compact receipts while complete records remain on disk.
- Preserve declared context modules as fixed authoring inputs. Prevent accepted
  meaning from leaking into those modules during ordinary package revision.
- Add a frozen authoring-evaluation run contract. Exercise it with one Codex
  run and one Claude run as limited evidence, not a causal model comparison.

### CLI and runtime

- Add a read-only package shell with deterministic lexical search across
  declared package material and exact release documentation.
- Reject non-global resource addresses after DNS resolution and reject unsafe
  regular-expression patterns in untrusted schemas.
- Add correctness-focused lint and JavaScript type gates to the release check.
- Deduplicate runtime primitives and extract the generated agent guide without
  changing its resolved output.

### Exact-release relationship

- Keep source packages on protocol family `0.3` without source rewriting.
- Require validation and regenerated handoffs when moving from exact release
  `0.3.0` to `0.3.1` because release-bound documents, schemas, conformance
  metadata, and receipts have new identities.

## 0.3.0 — 2026-08-02

| Surface | Version |
| --- | --- |
| Protocol family | `0.3` |
| Exact protocol release / `@seedspec/protocol` | `0.3.0` |
| Conformance suite | `0.3.0` |
| `@seedspec/runtime` | `0.3.0` |
| `@seedspec/cli` | `0.3.0` |

Protocol 0.3 makes the unified context lifecycle the breaking interoperability
change. The coordinated runtime and CLI release also advances guided authoring
as a separate first-party product surface.

### Guided authoring

- Add revision-checked authoring operations for findings, questions, answers,
  source attachments, and review closure.
- Add digest-bound text-document proposals, explicit author acceptance or
  rejection, and recoverable engine application. Accepted but unapplied changes
  block packing; undecided proposals remain visible advisories. Authors can
  retract accepted but unapplied changes without losing decision history.
- Keep authoring reads side-effect free and report stale or unreadable history
  as recoverable notices instead of command blockers.
- Publish the authoring result contract and keep CLI and future web frontends on
  one headless operation layer with replaceable storage boundaries.
- Publish the separate authoring change-proposal contract outside Protocol
  conformance and expose the complete lifecycle through structured CLI output.
- Shorten the human entry prompt while preserving the complete version-matched
  agent work order behind the CLI.
- Add an authoring quickstart, worked example, error model, and bundled
  documentation surfaces.
- Improve implementation handoff discovery for declared providers and bundled
  resources without turning discovery into activation.

### Unified context lifecycle

- Make `context.modules` the required semantic-input collection and
  `definition.module` the primary intent reference.
- Replace ambiguous source shapes with explicit `package`, `artifact`, and
  `resource` discriminators.
- Nest bridge bindings on target modules and keep bridge Skills as independent
  modules.
- Replace `context-modules.yaml` with digest-bound `context-index.yaml`.
- Add request, bundle, preparation-receipt, use-receipt, and integration-
  descriptor schemas.
- Add instance-scoped adapter registration, inert integration discovery,
  explicit native validation, verified bridge authoring, and atomic context
  preparation.
- Bind adapter files and bridge directories by digest. Never load adapter code
  during discovery.
- Keep artifacts passive. Primary intent is no longer an artifact disposition.
- Treat Protocol 0.3 as a clean cut. Retired package shapes require re-authoring.

### Composition carried forward

- Preserve purpose- and audience-aware modules with logical identity and
  namespaced native formats.
- Add explicit bridge Skill bindings as a portable fallback for Skill-aware
  harnesses while preserving native adapters and plain Markdown use.
- Add recursively bundled child packages and explicit parent-to-child
  integration seams.

## 0.2.3

| Surface | Version |
| --- | --- |
| Protocol family | `0.2` |
| Exact protocol release / `@seedspec/protocol` | `0.2.3` |
| Conformance suite | `0.2.3` |
| `@seedspec/runtime` | `0.2.3` |
| `@seedspec/cli` | `0.2.3` |

### Authoring and handoff ergonomics

- Show the complete version-matched authoring work order by default and add
  `author review --summary` as the shorter human-facing view.
- Bundle an optional `author-seedspec` skill and require explicit author consent
  before exporting it into a project.
- Let `seedspec prompt` accept a local package path or GitHub URL and produce a
  self-bootstrapping `npx @seedspec/cli begin ...` handoff that requires no
  global install or SeedSpec skill.

## 0.2.2

| Surface | Version |
| --- | --- |
| Protocol family | `0.2` |
| Exact protocol release / `@seedspec/protocol` | `0.2.2` |
| Conformance suite | `0.2.2` |
| `@seedspec/runtime` | `0.2.2` |
| `@seedspec/cli` | `0.2.2` |

- Correct the friendly authoring summary between completed review passes so it
  reports completed progress and the next review instead of saying that review
  has not started.

## 0.2.1

| Surface | Version |
| --- | --- |
| Protocol family | `0.2` |
| Exact protocol release / `@seedspec/protocol` | `0.2.1` |
| Conformance suite | `0.2.1` |
| `@seedspec/runtime` | `0.2.1` |
| `@seedspec/cli` | `0.2.1` |

### Authoring

- Add a path-independent, revisioned authoring-workspace snapshot that remains
  readable while a draft is invalid.
- Allow authoring workspaces to begin before a valid package exists and assign
  opaque workspace identity independently from package identity.
- Add automatic discovery for `workspace.yaml`, `seedspec.yaml`, and the
  conventional sibling `seedspec/` and `authoring/` layout.
- Make `npx @seedspec/cli author` the human front door and group status,
  review, questions, checks, history, evaluation, and packing beneath the
  author namespace.
- Keep exact versions, noninteractive npm confirmation, explicit paths,
  revisions, digests, and JSON as automation controls rather than beginner
  requirements.
- Record the shared headless-engine contract for CLI and web authoring,
  artifact-level portability, explicit acceptance of agent-proposed document
  changes, and agent-session model consent.

## 0.2.0

| Surface | Version |
| --- | --- |
| Protocol family | `0.2` |
| Exact protocol release / `@seedspec/protocol` | `0.2.0` |
| Conformance suite | `0.2.0` |
| `@seedspec/runtime` | `0.2.0` |
| `@seedspec/cli` | `0.2.0` |

### Protocol and conformance

- Add one normative language definition for SeedSpec concepts, authority,
  processing, operations, claims, and release boundaries.
- Bind normative schemas, documents, the complete conformance corpus,
  first-party implementation versions, and predecessor compatibility in
  `protocol-release.json`.
- Define five small protocol operations: validate, digest, resolve,
  resolve-resources, and capability-conformance.
- Add schema-valid release-bound conformance reports and two complete golden
  resolved handoffs.
- Define exact-release compatibility and the dry-run-first contract that the
  first real source migration must follow.
- Distinguish the package-author primary intent source from end-user applied
  intent and agent proposals.
- Allow a declared external intent format to serve as the primary definition
  without activating its native workflow.
- Add explicit package-fit dispositions, project-local intent contributions,
  and an intent readiness gate before implementation-profile choice.
- Distinguish package evidence, verification plans, baseline evidence,
  realization evidence, and outcome evidence and prevent subject substitution.
- Require verification plans for included completion-scope items and typed
  evidence references for recorded verification results.
- Add conformance cases for rich applied intent, unexplained adaptation,
  primary-intent artifact integrity, and omitted applied intent.
- Add structured capability revision history with semver-consistent breaking,
  additive, and clarifying change tags.
- Classify provider revision differences by direction, semver distance, review
  severity, and available structured change evidence.
- Add optional version-bound capability conformance suites for JSON Schema,
  structured acceptance scenarios, and adapter-run eval bundles.
- Add separate capability-conformance result records bound to exact contract,
  suite, realization, evaluator, check coverage, and evidence.
- Add optional ordered implementation task runbooks with stable task IDs,
  instructions, and validated package-local references.

### Reference tooling

- Add `seedspec prepare` as the resumable author entry point across baseline
  validation, guided review, author resolution, publish checking, optional
  independent evaluation, and packing.
- Add the `review` author-facing alias, a versioned `publish-check`, a
  digest-bound `eval` workspace for an author's fresh agent, and deterministic
  `pack` archives with inspection and receipt sidecars.
- Bundle version-matched authoring and adoption skills in the CLI and add
  explicit, collision-safe `seedspec skills list|export` commands.
- Add `seedspec upgrade` with dry-run-first migration from protocol `0.1` to
  `0.2` while preserving the author-owned package version.
- Make resolution atomic and emit one content-addressed,
  privacy-preserving `resolution-receipt.json`.
- Add `seedspec doctor`, including offline smoke verification and a `--full`
  mode backed by the conformance corpus bundled in `@seedspec/protocol`.
- Add `seedspec docs implementing` with three version-bound end-to-end examples.
- Add JSON and file output for `seedspec conformance`.
- Allow `seedspec begin` and the root package input to `seedspec resolve` to
  acquire a public GitHub repository or `/tree/<ref>/<package-path>` URL without
  running package scripts, submodules, or package-provided tooling.
- Add `--applied-intent` resolution input and `resolved-intent.yaml` handoff
  state with provenance, fit, contributions, and unresolved proposals.
- Make primary intent artifacts selected core input while keeping adapter and
  artifact workflows separately activated.
- Teach authoring audits and bundled skills to separate target intent,
  decision latitude, verification plans, and evidence subjects.
- Add `seedspec capability-conformance` to inspect suite bindings and validate
  runner-produced results without executing untrusted package content.
- Preserve each package's task order and referenced context in resolved
  `tasks.yaml` handoffs without inferring a workflow graph or completion claim.

### Documentation and package presentation

- Coordinate all first-party packages and the conformance suite on numeric
  release `0.2.0`, publish exact schemas under
  `/releases/0.2.0/schemas/`, and reserve the `v0.2` path as a family alias.
- Ship the normative protocol documents inside `@seedspec/protocol`, bind them
  by digest, and add reproducible cross-repository release checks plus a
  maintainer release skill.
- Publish narrowly scoped “skills help” evidence while explicitly treating
  saturated deterministic benchmarks as integrity gates rather than general
  implementation proof.
- Present SeedSpec as a broader authoring-and-distribution system built around
  the SeedSpec Protocol rather than treating the protocol as the entire product.
- Explain the stable semantic roles for product intent, adopter configuration,
  decision provenance, acceptance, implementation guidance, and evidence.
- Add an evidence-scoped evaluation summary and expand internal-enterprise,
  vendor, consultancy, ecosystem, and public-library distribution use cases.
- Update npm package descriptions and READMEs to give authoring, adoption, and
  package distribution first-class status without changing conformance claims.

## Previous design-alpha publication

| Surface | Version |
| --- | --- |
| Protocol family | `0.1` |
| `@seedspec/protocol` | `0.1.0-alpha.2` |
| Conformance suite | `1.9.0` |
| `@seedspec/runtime` | `0.1.0-alpha.3` |
| `@seedspec/cli` | `0.1.0-alpha.4` |

### Protocol and conformance

- Define the normative release bundle as the protocol specification, versioned
  JSON Schemas, and self-contained conformance contract.
- Clarify the package, core-intent, implementation-profile,
  implementation-resource, and package-scoped-skill boundaries.
- Require conformance fixture paths to remain inside the suite directory.
- Add a conformance fixture for unmet capability declarations without relying
  on reference-runtime test data.

### Reference tooling

- Add `seedspec version [--json]` with protocol, schema-package,
  conformance-suite, runtime, and CLI version output.
- Report the conformance-suite version in human-readable results.
- Rename the package-to-agent prompt formatter to
  `formatPackageAgentPrompt`.
- Record package-scoped skill use as `consulted` or `skipped`, including
  migration from the earlier `loaded` state value.

### Publication

- Label normative, informative, and rationale documents explicitly.
- Add a public glossary and contributor review contract.
- Standardize public npm examples on the `next` tag for design-alpha releases.
- Publish canonical schema URLs through `seedspec.dev`.
