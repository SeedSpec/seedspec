# `@seedspec/cli`

Reference command-line interface for the SeedSpec Protocol 0.6 structural core.
`seedspec --help` is the live command list if this page drifts.

```bash
npx @seedspec/cli init ./package [--id <id>] [--name <name>] [--force] [--json]
npx @seedspec/cli validate <./package | ./SPEC.md | -> [--verbose]
npx @seedspec/cli digest <./package | ./SPEC.md | ->
npx @seedspec/cli design-table ./context-modules/brand/DESIGN.md [--write]
npx @seedspec/cli inspect <./package | ./SPEC.md | -> [--json] [--verbose]
npx @seedspec/cli flatten <./package | ./SPEC.md | -> [--inline] [--output ./flattened/SPEC.md]
npx @seedspec/cli check <./package | ./SPEC.md | -> [--json] [--strict] [--verbose]
    [--evidence <file>] [--evaluate ./evaluate.mjs --workspace ./impl]
    [--output <file.json>]
npx @seedspec/cli lock ./package [--output seedspec.lock.json] [--json]
npx @seedspec/cli verify-lock seedspec.lock.json [--json]
npx @seedspec/cli repin <./package | ./SPEC.md> [--check] [--json]
npx @seedspec/cli modules sync ./package [--write] [--allow-todo] [--json]
npx @seedspec/cli get ./package --digest sha256:... --output ./copy
npx @seedspec/cli preview ./package [--port <number>]
    [--evaluate ./evaluate.mjs --workspace ./impl]
npx @seedspec/cli project ./package [--file <project.yaml>] [--json]
    [--profile <id>] [--set <id=value>] [--enable <id>]
npx @seedspec/cli skill [--output ./SKILL.md]
npx @seedspec/cli install ./package [--harness claude-code|codex|agents]...
    [--dir ./project] [--force] [--dry-run] [--json]
npx @seedspec/cli install verify [--dir ./project] [--json]
npx @seedspec/cli install sync [--dir ./project] [--dry-run] [--json]
npx @seedspec/cli conformance [cases.yaml] [--json] [--output <report.json>]
npx @seedspec/cli version [--json]
```

`validate`, `digest`, and `inspect` accept a package directory, a standalone
Markdown spec file, or `-` for stdin, and are read-only. `flatten` writes only
the explicit output path (`--inline` embeds eligible context modules and
bundled packages into one portable `SPEC.md`). `check` may run a caller-supplied evaluator against a
workspace; it does not execute files from the package. `check --output` writes
JSON: a shaped evidence record when verification ran, or the full check report
otherwise. `init` writes `SPEC.md` and can print the created record as JSON.
`project` writes adopter selections outside the package. `skill` prints or
copies the consumer implementation skill.

## Content warnings

`validate`, `check`, and `inspect` report binary files, executables, and
archives as warnings. They never make a package invalid and never change the
`check` status: packages may carry them, and a host decides what to allow.

- Binary: the file has a NUL byte or is not valid UTF-8.
- Executable: a binary file whose header is ELF, Mach-O (thin or universal),
  PE or MZ, WebAssembly, or a Java class file.
- Archive: zip (and jar), tar, gzip, 7z, xz, zstd, or bzip2. Its contents are
  not inspected.
- Script: a text file that starts with `#!`. It is source, not an
  executable, and is counted separately for information.

Detection reads bytes only. File names are hints and permission bits are not
part of the package digest, so neither is used. Bundled packages are scanned
too, with paths relative to the root package. Each line prints only when its
count is nonzero, so a package with none prints nothing extra.

```text
$ seedspec validate ./package
Valid SeedSpec package: org.example.kit@1.0.0
...
Contains binary files: 3
Contains executables: 1
Contains archives (contents not inspected): 1
Scripts (text with #!, not executables): 1
```

`--verbose` adds one line per file: path, size, kind, and where it sits (a
module root, a format file, a bundled package, or `package root /
unreferenced`), so an agent can ask what a file is for.

```text
$ seedspec validate ./package --verbose
...
Binary files:
  bin/tool  16384 bytes  executable (ELF)  package root / unreferenced
  bundled-packages/tools/bin/helper.wasm  912 bytes  executable (WebAssembly)  bundled package tools (bundled-packages/tools) / unreferenced
  context-modules/brand/logo.png  2048 bytes  PNG image  module brand (context-modules/brand)
  data/bundle.zip  512 bytes  archive (zip), contents not inspected  package root / unreferenced
Scripts:
  scripts/run.sh  64 bytes  script (#!/bin/sh)  package root / unreferenced
```

`inspect --json` and `check --json` always include the full list under
`contents`, with `warnings` codes `CONTAINS_BINARY_FILES`,
`CONTAINS_EXECUTABLES`, and `CONTAINS_ARCHIVES`.

## Syncing context module entries

Every context module needs a `context_modules` entry. `modules sync` finds
module entrypoints under `context-modules/` that the manifest does not declare
and proposes entries for them. Grouping folders work:
`context-modules/behaviors/retry/BEHAVIOR.md` becomes module `retry`.

- `id` is the directory name (slugged when the name is not a valid id).
- `type` comes from the file name, as a hint: `INTENT.md`, `SKILL.md`,
  `BEHAVIOR.md`, `EVALUATION.md` or `EVAL.md`, `POLICY.md`, `REFERENCE.md`,
  `PROFILE.md` (`implementation-profile`), `DESIGN.md`. Names for types
  Protocol 0.6 does not have, such as `ASSETS.md`, are reported and not
  written.
- `description` comes from the entrypoint's frontmatter. Without one the
  entry gets a TODO description, which `--write` refuses unless
  `--allow-todo`.
- Files below a module root, and files beside a `SKILL.md`, belong to that
  module and are not proposed. Two entrypoints that would get the same id
  are reported for you to add by hand.

The default is a dry run that prints a diff and writes nothing. `--write`
appends the entries to the `context_modules` list where it lives, in `SPEC.md`
frontmatter or `seedspec.yaml`, matching its indentation and keeping every
other byte. A package that validated before must still validate, or nothing
is written. Existing entries are never changed or removed: an entry whose path
no longer exists is reported as stale, and an entry whose type differs from
its file name's hint gets a warning, because names are hints.

```text
$ seedspec modules sync ./package
Manifest: /work/package/SPEC.md (frontmatter context_modules)

--- SPEC.md
+++ SPEC.md
@@ -11,6 +11,10 @@
     type: skill
     description: Its directory was deleted.
     path: context-modules/removed/SKILL.md
+  - id: retry
+    type: behavior
+    description: Retry transient failures twice.
+    path: context-modules/behaviors/retry/BEHAVIOR.md
 ---
 # Grouped
 

Would add 1 module(s) to grouped@1.0.0; 2 declared entries unchanged
Skipped: context-modules/brand/ASSETS.md: ASSETS.md suggests asset, which is not a type in 0.6
Stale: removed: context-modules/removed/SKILL.md does not exist; left as is
Warning: dialog declares type behavior; file name SKILL.md suggests skill (names are hints; left as is)
Validates after sync: no ([INVALID_REFERENCES] Context module removed does not reference a file: context-modules/removed/SKILL.md)
Dry run: nothing written; pass --write to apply
```

`init` points at `modules sync` when the directory already has module
entrypoints.

## Re-pinning bundled packages

Editing a bundled package changes its digest, so the pin in its parent's
`bundled_packages` goes stale, and so does every pin above it. `repin` walks the
tree depth-first, re-pins each child's own children first, then writes the new
digest into each parent's declaration: the directory digest for a `path` child,
the single-file digest of the inline bytes for an `inline` child.

- Only the `digest:` scalar changes, in `SPEC.md` frontmatter or the root
  `seedspec.yaml`, wherever the declarations live. Comments, quoting, and every
  other byte stay as written. An empty `digest:` is filled.
- `id` and `version` are never rewritten. A declaration whose `id` or `version`
  does not match its child fails the command (`BUNDLED_PACKAGE_IDENTITY_MISMATCH`).
- The re-pinned tree is validated before anything is written, and then every
  changed file is written or none is.
- A pin whose digest changes under the same version prints a notice: published
  versions are expected to keep stable digests, so bump the version if that one
  was published. `repin` never bumps it.
- `--check` writes nothing, prints the drift, and exits nonzero when any pin is
  stale, for CI. `--json` reports each pin's parent, file and line, and old and
  new digest.

```text
$ seedspec repin ./package
REPINNED org.example.captions@1.0.0 (path) in org.example.pipeline
  file: /work/package/SPEC.md:286
  old: sha256:d3e79690514e1443b19547fea66d3fe4915e2455334778e24d4beb55a8b80b12
  new: sha256:20be30cd45d122ad48f7232a7e6b74ff16a613e15da142cfeeae5dd357f8c2bd
OK org.example.brand-qa@1.0.0 (path) in org.example.pipeline

Re-pinned 1 of 2 pin(s) in org.example.pipeline@1.0.0
Wrote: /work/package/SPEC.md
Digest: sha256:e5850fb2… -> sha256:c7088849…
Notice: org.example.captions@1.0.0 has a new digest under the same version. …
```

## Installing context modules as skills

`install` is a bridge for harnesses that load Agent Skills but do not support
SeedSpec yet. It validates the package, then writes one skill folder per
installable module into the project (`--dir`, default the current directory):

| `--harness` | Skills directory |
| --- | --- |
| `claude-code` | `.claude/skills/` |
| `codex` | `.agents/skills/` |
| `agents` (default) | `.agents/skills/` |

| Module type | Installed as |
| --- | --- |
| `skill` | The module folder, copied as-is. Skills that validation accepts leniently are normalized instead of refused: an invalid `name` is slugged (`Print-Cards` → `print-cards`), a missing description comes from the module declaration, invalid `compatibility` or `metadata` is dropped or stringified, and a `SKILL.md` that is not in its own folder is copied alone. |
| `behavior` | A generated rules skill from `name`, `description`, `strength`, `applies-when`, Outcome (the checks), Recovery, and Known failures (common mistakes), with a look-before-delivering step. A `## Judge` section is never copied. Installing a `must` behavior prints a warning that the bridge cannot judge it. |
| `reference` | A generated on-demand skill. Its description is the reference's `description`, which should say when to open it. Data files beside the entrypoint are copied. |
| `design` | A generated `design-<name>` skill that tells the builder to compile the values into its theme, with the `DESIGN.md` prose and values table and every token file beside it. The table is copied, not regenerated. |
| `intent` | The owner's intent modules become one `<package>-decisions` skill, read before any other skill. Its `overrides` list (`<bundled-package>/<module>` with a reason) keeps those vendor modules from being installed. A bundled package's intent is not installed. |
| `evaluation`, `policy`, `implementation-profile` | Not installed; the output lists them with the reason. |

Modules whose `applies_to.stages` names neither `implementation` nor
`verification` are not installed.

Modules from bundled packages are installed too, with the bundled package id
as a name prefix (`print-kit-bleed`) and a line saying the owner's decisions
skill, request, `SPEC.md`, and modules take precedence. A vendor module the
owner overrides is not installed; the lock and the output record it as
overridden with the owner's reason. An optional bundled package is
installed only when `optional_packages` in the project's
`.seedspec/project.yaml` enables it.

`.seedspec/install-lock.json` records each package's source (relative to the
project directory), digest, installed bundled packages, harnesses, and the
digest and source package of every installed skill folder. `install verify` exits nonzero when the
package changed or an installed skill was modified or removed. `install sync`
reinstalls every recorded package from its source, restores modified skills,
and removes skills a package no longer produces. `install` refuses to replace a
skill folder that the lock does not record unless `--force` is given.

What the bridge loses compared with a harness that supports SeedSpec:

- No independent judge. A behavior becomes instructions the builder checks
  against its own work; its report is not evidence, there is no feedback loop,
  and `strength` is only words.
- Precedence between owner and vendor modules is one sentence in each vendor
  skill; nothing enforces it.
- Owner decisions are a skill the model has to open, not always-on context;
  `policy`, `evaluation`, and the selected implementation profile are not
  installed.
- A reference is framed as a skill; that it is not normative is one sentence.
- A design module gives the builder values to compile; nothing compiles the
  theme or checks the rendered values.
- Opening a skill is up to the model and the harness, and `applies_to`
  scoping beyond stages is not carried.

This family also validates packages that target the previous family,
`target_protocol: "0.5"`, under 0.5 rules; earlier families are rejected. The
CLI is experimental; pin exact versions.
