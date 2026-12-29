# `@seedspec/cli`

Reference command-line interface for the SeedSpec Protocol 0.6 structural core.
`seedspec --help` is the live command list if this page drifts.

```bash
npx @seedspec/cli init ./package [--id <id>] [--name <name>] [--force] [--json]
npx @seedspec/cli validate <./package | ./SPEC.md | ->
npx @seedspec/cli digest <./package | ./SPEC.md | ->
npx @seedspec/cli design-table ./context-modules/brand/DESIGN.md [--write]
npx @seedspec/cli inspect <./package | ./SPEC.md | -> [--json]
npx @seedspec/cli flatten <./package | ./SPEC.md | -> [--inline] [--output ./flattened/SPEC.md]
npx @seedspec/cli check <./package | ./SPEC.md | -> [--json] [--strict]
    [--evidence <file>] [--evaluate ./evaluate.mjs --workspace ./impl]
    [--output <file.json>]
npx @seedspec/cli lock ./package [--output seedspec.lock.json] [--json]
npx @seedspec/cli verify-lock seedspec.lock.json [--json]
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
