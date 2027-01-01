# `@seedspec/cli`

Reference command-line interface for the SeedSpec Protocol 0.7 (draft) structural core.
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
npx @seedspec/cli module list <./package | ./SPEC.md> [--type <type>] [--stage <stage>] [--json]
npx @seedspec/cli module show <./package | ./SPEC.md> <module> [--json]
npx @seedspec/cli module verify <./package | ./SPEC.md> [<module>] [--json]
npx @seedspec/cli module sync ./package [--write] [--allow-todo] [--json]
npx @seedspec/cli get ./package --digest sha256:... --output ./copy
npx @seedspec/cli preview ./package [--port <number>]
    [--evaluate ./evaluate.mjs --workspace ./impl]
npx @seedspec/cli project ./package [--file <project.yaml>] [--json]
    [--profile <id>] [--set <id=value>] [--enable <id>]
npx @seedspec/cli skill [--output ./SKILL.md]
npx @seedspec/cli skill install --seedspec [--harness claude-code|codex|agents]...
    [--dir ./project] [--force] [--dry-run] [--json]
npx @seedspec/cli skill install ./package <skill-module>... [--seedspec]
    [--harness claude-code|codex|agents]... [--dir ./project] [--force]
    [--dry-run] [--json]
npx @seedspec/cli skill install ./package --all-skills [--yes] [...]
npx @seedspec/cli skill list [./package] [--dir ./project] [--json]
npx @seedspec/cli skill verify [--dir ./project] [--json]
npx @seedspec/cli skill sync [--dir ./project] [--dry-run] [--json]
npx @seedspec/cli skill remove <package> <skill>... | --all [--yes]
    [--dir ./project] [--dry-run] [--json]
npx @seedspec/cli skill remove --seedspec [--dir ./project] [--dry-run] [--json]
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
`project` writes adopter selections outside the package. `module` lists and
reads a package's context modules; `skill` prints the SeedSpec skill and
installs it or a package's skill modules (see below).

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
- Hidden file: a dot path such as `.devcontainer/devcontainer.json`, which a
  0.7 package may carry inside a module root only. It is counted so it is
  never invisible.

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
Hidden files (dot paths): 1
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
Hidden files:
  context-modules/dev-env/.devcontainer/devcontainer.json  91 bytes  module dev-env (context-modules/dev-env)
```

`inspect --json` and `check --json` always include the full list under
`contents`, with `warnings` codes `CONTAINS_BINARY_FILES`,
`CONTAINS_EXECUTABLES`, `CONTAINS_ARCHIVES`, and `CONTAINS_HIDDEN_FILES`.
Hidden files are listed under `contents.hidden`.

## Syncing context module entries

Every context module needs a `context_modules` entry. `module sync` finds
module entrypoints under `context-modules/` that the manifest does not declare
and proposes entries for them. Grouping folders work:
`context-modules/behaviors/retry/BEHAVIOR.md` becomes module `retry`.

- `id` is the directory name (slugged when the name is not a valid id).
- `type` comes from the file name, as a hint. For a 0.7 package that is any
  name in the release's `canonical_names`, singular or plural (`ASSETS.md`,
  `DEPENDENCIES.md`, `POLICIES.md`, `EVAL.md`, ...). For a 0.6 package it is
  `INTENT.md`, `SKILL.md`, `BEHAVIOR.md`, `EVALUATION.md` or `EVAL.md`,
  `POLICY.md`, `REFERENCE.md`, `PROFILE.md` (`implementation-profile`), or
  `DESIGN.md`; names for types 0.6 does not have, such as `ASSETS.md`, are
  reported and not written.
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
$ seedspec module sync ./package    # a package that targets "0.6"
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

`init` points at `module sync` when the directory already has module
entrypoints.

`modules sync`, the 0.6.3 name, still works.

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

## Navigating context modules

`module` commands let an agent (or a person) see what a package carries
without reading every file. They accept a package directory, a single-file
`SPEC.md`, or `-`, and never run package content.

- `module list` prints every context module, grouped by type with counts:
  its ref, entrypoint path (or `inline`), declared format, stages, and
  description. Bundled modules are included as `<bundled-package>/<module>`
  (deeper ones as `<a>/<b>/<module>`). `--type` takes a type word (singular
  or plural, `profile` for `implementation-profile`); `--stage` keeps modules
  whose `applies_to.stages` includes that stage or that name no stages.
- `module show <package> <module>` prints one module's declaration, the list
  of files beside its entrypoint with their sizes, and the entrypoint
  Markdown. A bare module id works when only one module has it.
- `module verify <package> [<module>]` validates the package and prints its
  digest and each module's format status (`valid`, `lenient`,
  `self-declared`, `unknown`, or `unformatted`). An invalid package exits
  nonzero.

```text
$ seedspec module list ./owner-vendor
study-cards@1.0.0: 5 context modules (3 in bundled packages)
intent (1)
  decisions  context-modules/decisions/INTENT.md  [dev.seedspec.intent/0.2]
    Owner decisions, including the vendor rule they override.
behavior (2)
  answers-upright  context-modules/answers-upright/BEHAVIOR.md  [dev.seedspec.behavior/0.3]
    Each answer prints upright behind its own question.
  print-kit/bleed-margins  bundled-packages/print-kit/context-modules/bleed-margins/BEHAVIOR.md  [...]
...
```

## Installing skills

`skill` commands write Agent Skills where existing harnesses look, in the
project (`--dir`, default the current directory):

| `--harness` | Skills directory |
| --- | --- |
| `claude-code` | `.claude/skills/` |
| `codex` | `.agents/skills/` |
| `agents` (default) | `.agents/skills/` |

Nothing is generated from other module types. A package can carry a thousand
behaviors; the agent reads them with `module list` and `module show` and
decides how to use them. Only two things install as skills, and both only
when named.

### The SeedSpec skill

```bash
seedspec skill install --seedspec --harness claude-code   # .claude/skills/seedspec/
seedspec skill                                            # print its SKILL.md
```

`seedspec` is a static skill shipped inside this CLI: what a package is and
that `SPEC.md` is the authority, the structure pattern, precedence and owner
overrides, that type and file name are the author's hints, what each module
type usually holds (as expectations, not rules), a working order, the CLI
toolbox with example commands, how to install the package's own skill
modules, the untrusted-content rule, and a pointer to the optional
`seedspec-engineer` workflow. `SKILL.md` stays short; per-type detail and the
`SPEC.md` field guide are in `references/`. It is generated from the
release's module type list by `npm run skill:seedspec`, and a test fails when
the shipped files drift.

### A package's skill modules

```bash
seedspec skill list ./package                      # skill modules you can install
seedspec skill install ./package render-check      # one skill
seedspec skill install ./package print-kit/imposition render-check
seedspec skill install ./package --all-skills      # every skill, after confirming
```

- Only modules of type `skill` install. Naming another type is refused and
  points to `module show`.
- The skill folder is copied as-is, with every file beside `SKILL.md`. Skills
  that validation accepts leniently are normalized instead of refused: an
  invalid `name` is slugged (`Print-Cards` → `print-cards`), a missing
  description comes from the module declaration, invalid `compatibility` or
  `metadata` is dropped or stringified, and a `SKILL.md` that is not in its
  own folder is copied alone.
- A bundled skill is named `<bundled-package>/<module>` and installs with the
  package id as a prefix (`print-kit-imposition`). One the owner overrides is
  refused with the owner's reason. One in an optional bundled package is
  refused until `optional_packages` in `.seedspec/project.yaml` enables it.
- With a package and no module, `skill install` lists the skill modules and
  writes nothing.
- `--all-skills` prints the count and the list first. On a terminal it asks;
  anywhere else it needs `--yes`. Overridden and disabled skills are skipped
  and listed.
- Installs are additive. Installing more skills keeps the ones already
  installed and refreshes them from the package.
- `skill install` refuses to replace a skill folder that the lock does not record
  unless `--force` is given, and never replaces the `seedspec` skill.

### Lock, list, verify, sync, remove

`.seedspec/install-lock.json` records each package's source (relative to the
project), digest, harnesses, and every installed skill's module ref and
digest, plus the `seedspec` skill's digest and harnesses.

- `skill list` prints what the lock records; `skill list <package>` prints
  the package's skill modules and which are installed.
- `skill verify` exits nonzero when a package changed, an installed skill was
  modified or removed, a recorded skill module is gone or now overridden, or
  this CLI ships a different `seedspec` skill.
- `skill sync` refreshes every recorded skill from its package and the
  `seedspec` skill from this CLI. It never deletes anything; a skill whose
  module is gone is reported with the `skill remove` command to run.
- `skill remove <package> <skill>...` deletes the named skills (by installed
  name or module ref; the package by id or path) from every harness
  directory. It prints what it removes and asks on a terminal. `--all` removes
  every skill of that package and needs `--yes` off a terminal.
  `skill remove --seedspec` removes the `seedspec` skill.

A lock written by CLI 0.6.3 or earlier also records generated skills for
behavior, reference, design, and intent modules. This CLI no longer produces
those. `skill verify` and `skill sync` leave them in place, list each one as
no longer produced with the `seedspec skill remove <package> <skill>` command
that removes it, and never delete them on their own. Skill modules in such a
lock are refreshed as usual and produce the same bytes as 0.6.3.

This release also validates packages that target `"0.6"` and `"0.5"` under
their own rules. `validate` prints warnings and info after the module formats;
they never change the exit code. The CLI is experimental; pin exact versions.
