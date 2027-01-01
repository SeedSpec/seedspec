# Versioning

> Informative. Family-to-family compatibility is project strategy, not a
> protocol guarantee. See the repository [README](../README.md).

Keep these identities separate even when a UI shows one number:

| Identity | What it names |
| --- | --- |
| Protocol family | `target_protocol` when present |
| Exact runtime / schema | The installed contract that accepted the package |
| Package version | The author's `version` in `SPEC.md` |
| Package digest | The exact authored bytes |

A shared family does not mean two exact runtimes are interchangeable.
While the protocol is experimental, patch releases can change accepted
structure. Revalidate after a runtime change.

## Exact release assets

An exact release URL, `https://seedspec.dev/releases/<release>/`, serves the
schema files, `protocol-release.json`, and `release.json` of one release.
`protocol-release.json` records each schema's digest. The same files are
attached to the GitHub release for `v<release>` with a build provenance
attestation; check a copy with
`gh attestation verify <file> --repo SeedSpec/seedspec`. A pass identifies
where and how the bytes were built, not their quality. See
[security](security.md#release-provenance).

## Compatibility policy

- A runtime accepts its own family and the earlier families its release
  lists, each under that family's rules and, from 0.7, with that family's
  exact release schemas. A 0.7 runtime validates `target_protocol: "0.6"`
  packages under 0.6 rules and `"0.5"` packages under 0.5 rules, so published
  0.5 and 0.6 packages keep working without changes. A family leaves the list
  only after its removal is announced in the changelog one family ahead.
- Package digests never depend on the runtime. A runtime upgrade cannot change
  the digest of unchanged bytes, so locks keep verifying.
- A patch release fixes defects. It does not add required fields, remove
  accepted structure, or change what a format version means.
- A built-in format version is never changed in place. A breaking change gets
  a new format version, and the runtime keeps accepting the old one for the
  rest of the family.
- Deprecations are announced in the changelog one family before removal.

Do not put project state, receipts, or verification results in the
package version. Those are different objects.

## Migrating from 0.6 to 0.7

Draft: Protocol 0.7 is unreleased, and everything in this section can still
change.

Nothing forces a migration: a 0.7 runtime keeps validating unchanged 0.6 and
0.5 packages under their own rules, with the exact 0.6.3 schemas, and reports
no new diagnostics for them. Migrate when a package needs something 0.7 adds.

### What changed in the manifest

The 0.7 `seedspec.schema.json` differs from 0.6 in three ways that change what
it accepts:

- `target_protocol` accepts `"0.5"`, `"0.6"`, or `"0.7"`.
- `context_modules[].type` accepts any identifier. The built-in types add
  `asset`, `fixture`, `connection`, `environment`, and `dependency`. A dotted
  type such as `canvasview.template` is host-defined and reported as info
  (`HOST_MODULE_TYPE`); any other unknown type is read as Markdown with a
  warning (`UNKNOWN_MODULE_TYPE`).
- Root `linked_files` lists files linked by digest.

No field was removed or made required.

### Rules that changed

- A `design` module may use any Markdown file name, and so may an
  `implementation-profile` module; `DESIGN.md` and `PROFILE.md` are canonical
  names, not requirements. A `skill` module still requires `SKILL.md`.
- A file name that is another type's canonical name validates with a warning
  (`MODULE_FILE_NAME_HINT`), for built-in types only. A host-defined or
  unknown type gets no file-name warning.
- `dev.seedspec.behavior` moves to `0.4`: `name` no longer has to equal the
  module directory name, so behaviors can sit in grouping or descriptively
  named directories. Nothing else changed. A skill's `name` still equals its
  directory name, because Agent Skills requires it.
- `dev.seedspec.environment` `needs.host` takes the Dev Container
  `hostRequirements` shape (`cpus`, `memory`, `storage`, `gpu`) as hints.
- A module root may hold dot paths such as `.devcontainer/devcontainer.json`.
  They are refused elsewhere, and validation counts them in the content report.
- Built-in formats add `dev.seedspec.asset`, `.fixture`, `.connection`,
  `.environment`, and `.dependency`, each at version `0.1`. Every other 0.6
  format version is unchanged; a bundled byte-identical copy of its 0.6.0,
  0.6.1, 0.6.2, or 0.6.3 schema still validates.

### Retarget

1. Set `target_protocol: "0.7"` and bump `version`. The digest changes, so
   re-pin parents with `seedspec repin`.
2. If the package carries linked files under the interim key
   `extensions["canvasview.template"].linked_files`, move the list to root
   `linked_files`. It is a key move: the shape and field names are the same.
   Hosts that emitted the interim extension key, under either
   `linked_files` or its earlier name `artifacts`, should keep reading it;
   validation never interprets extension values.
3. Move material that 0.6 forced into `reference` modules with a
   bring-your-own format to the built-in type that fits, if any: a Dev
   Container or Compose file to `environment`, an MCP server or API contract
   to `connection`, libraries and lock files to `dependency`, test and preview
   data to `fixture`, logos and fonts to `asset`.
4. Change a behavior's `dev.seedspec.behavior/0.3`, in its declaration and
   its frontmatter `format`, to `0.4`. Nothing else in it needs to change.
5. Move a `.devcontainer/` or other dotfile that 0.6 forced you to rename back
   to its own name inside the module root, if the module's Markdown points at
   it.
6. Run `seedspec validate` with a 0.7 CLI and read the warnings.

### Mixed families

- A 0.7 parent can bundle unchanged 0.6 and 0.5 children; each validates under
  its own rules.
- 0.6 and 0.5 tools reject 0.7 packages (`INVALID_MANIFEST`), including a 0.7
  child bundled in an older parent.
- Without `target_protocol`, a package follows the installed runtime's family,
  so a 0.7 runtime applies 0.7 rules.

## Migrating from 0.5 to 0.6

Nothing forces a migration: a 0.6 runtime keeps validating unchanged 0.5
packages under 0.5 rules. Migrate when a package needs something 0.6 adds.

### What changed in the manifest

The 0.6 `seedspec.schema.json` differs from 0.5 in three ways that change
what it accepts:

- `target_protocol` accepts `"0.5"` or `"0.6"`.
- `context_modules[].type` adds `design`.
- `context_modules[].format` adds optional `digest`, the `sha256:` of a
  bring-your-own schema bundled at `format.path`.

No field was removed or made required. The built-in `dev.seedspec.*` formats,
precedence, and `seedspec skill install` add no manifest field; see the
[changelog](../CHANGELOG.md).

### Retarget

1. Set `target_protocol: "0.6"`. It takes a family, never an exact release:
   `"0.6.1"` is rejected as `INVALID_MANIFEST`.
2. Bump `version`. Changing `target_protocol` changes the package bytes, so it
   changes the digest. Existing pins in parent `bundled_packages`, locks, and
   `metadata.derived_from` keep pointing at the old bytes, which remain a valid
   0.5 package. A parent that pins the old digest fails with
   `BUNDLED_PACKAGE_IDENTITY_MISMATCH` until it is re-pinned, and one id and
   version with two digests in a package tree is invalid.
3. Run `npx -y @seedspec/cli@0.6 validate <package>`.

Retargeting alone keeps a valid 0.5 package valid when no module declares a
`format` that 0.6 checks: a `dev.seedspec.*` ID, the `io.agentskills.skill`
alias, or a schema at `format.path`. Under 0.5 rules a 0.6 runtime does not
check module content against formats; under 0.6 rules it does, so such a
module is checked once the package is retargeted, and can fail. Other format
IDs are reported as unknown and not checked.

### Built-in formats are a separate step

`format` stays optional. Declaring a built-in format makes `validate` check the
module's content, and content that does not match is an error
(`MODULE_FORMAT_INVALID`). Opt in one module at a time. Frontmatter allows only
the keys listed. Every format except `dev.seedspec.skill` requires frontmatter
`format: <id>/<version>`, and `format.digest` is never declared for a built-in
format.

| Type | Format | Entrypoint | Content rules |
| --- | --- | --- | --- |
| `intent` | `dev.seedspec.intent/0.2` | any Markdown | `name`, `description`, `format`; optional `overrides` (`module: <bundled-package-id>/<module-id>`, `reason`), each target a module of a directly bundled package |
| `skill` | `dev.seedspec.skill/1` | `SKILL.md` | Agent Skills 1: `name` (lowercase letters, digits, hyphens; equals the module directory name) and `description`; optional `license`, `compatibility`, `metadata`, `allowed-tools`; no `format` key. With a nonempty `description`, other failures are warnings |
| `behavior` | `dev.seedspec.behavior/0.3` | `BEHAVIOR.md` | `name` (equals the module directory name), `description`, `format`; optional `strength` (`must`, `should`, `may`), `applies-when`. Body has `## Outcome` and `## Recovery`; may have `## Known failures` and `## Judge` |
| `evaluation` | `dev.seedspec.evaluation/0.2` | any Markdown | `name`, `description`, `format`, `checks`: each `id`, `kind: command`, `description`, `run.argv`; optional `criterion`, `run.timeout_seconds` |
| `policy` | `dev.seedspec.policy/0.3` | any Markdown | `format`, `rules`: each `id`, `strength`, `rule`, optional `enforce`; optional `name`, `description`, `workspace`, `on_conflict`, `metadata` |
| `reference` | `dev.seedspec.reference/0.2` | any Markdown | `name`, `description`, `format` |
| `implementation-profile` | `dev.seedspec.implementation-profile/0.2` | `PROFILE.md` | `name`, `description`, `format` |
| `design` | `dev.seedspec.design/0.1` | `DESIGN.md` | `name`, `description`, `format`, `modes`, `source` (`tokens/` or a directory under it); optional `metadata`. One DTCG 2025.10 token file per mode at `<source><mode>.tokens.json`, and a current generated values table (`seedspec design-table <DESIGN.md> --write`) |

The full rules are in [protocol](protocol.md#validating-a-built-in-format).

### Mixed families

- 0.6 tools validate `"0.5"` packages under 0.5 rules: no `design` type, no
  `format.digest` (`NOT_IN_TARGET_PROTOCOL`), and no format content checks. A
  0.6 parent can bundle an unchanged 0.5 child.
- 0.5 tools reject 0.6 packages (`INVALID_MANIFEST`), including a 0.6 child
  bundled in a 0.5 parent. Retarget only when every consumer that validates
  the package runs a 0.6 runtime.
- Without `target_protocol`, a package follows the installed runtime's family,
  so a 0.6 runtime applies 0.6 rules.

### Single-file flattening

Unchanged from 0.5: `flatten --inline` refuses (`CANNOT_INLINE_MODULE`) a
module with `format.path`, and a module whose directory under
`context-modules/` holds any other file, including another module's entrypoint
such as a `SKILL.md` and a `BEHAVIOR.md` side by side. Modules directly in
`context-modules/` are not affected. Give each module that must travel inline
its own directory with no companion files.

### 0.6.1

0.6.1 replaces the identifier pattern with one that accepts and rejects exactly
the same strings. It needs no migration: a package valid under 0.6.0 is valid
under 0.6.1, including one that bundles a byte-identical copy of a 0.6.0
built-in schema.

### 0.6.2

0.6.2 rejects an `overrides` key in the frontmatter of a context module that
does not declare `dev.seedspec.intent` (`OVERRIDES_WITHOUT_INTENT_FORMAT`).
Such a key never took effect: validation read the module as plain Markdown,
and the vendor module it named stayed in force. To keep the override, put it
in an intent module with `format: { id: dev.seedspec.intent, version: "0.2" }`
in its `context_modules` entry and `format: dev.seedspec.intent/0.2` in its
frontmatter; otherwise remove the key. Packages that target `"0.5"` are
unaffected. A package that bundles a byte-identical copy of a 0.6.0 or 0.6.1
built-in schema still validates.

### 0.6.3

0.6.3 changes tooling only and needs no migration. `validate`, `check`, and
`inspect` report binary files, executables, and archives as warnings; they
never change validity or the `check` status, and packages may include them.
`seedspec module sync` (`modules sync` in 0.6.3) proposes `context_modules`
entries for undeclared module entrypoints. A package that bundles a byte-identical copy of a 0.6.0,
0.6.1, or 0.6.2 built-in schema still validates.
