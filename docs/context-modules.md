# Context modules

> Informative. Normative rules are in `protocol.md`.

A context module is a Markdown entrypoint plus whatever material sits
beside it: code, fixtures, configuration, images. It can be a skill, an
evaluation, a policy, a profile, design values, assets, fixtures, a
connection, an environment, dependencies, or other readable context.

`SPEC.md` is the destination. Modules are not a second spec.

## 0.7 shape

- Direct `path` from the package root, or `inline` Markdown content for
  single-file packages; grouping directories such as
  `context-modules/frontend/dialog/SKILL.md` are fine, and every module keeps
  its own manifest entry
- A `type` that hints how a consumer should handle the module: one of
  thirteen built-in types, a host-defined dotted type such as
  `canvasview.template`, or an unknown type read as Markdown with a warning
- A file name that is also a hint: canonical names help a harness sort
  modules at a glance, and the harness still judges the content
- Optional format metadata for deeper interpretation
- Applicability may select by lifecycle stage, local capability, or local
  success criterion

No required headings. No bridge-Skill protocol. No preparation receipt
as package content.

## Types and handling

A consumer keys on the type: it picks the handler and the Markdown fallback.
Compiling or enforcing a module needs a known, valid format. A consumer that
does not handle a type, or cannot validate its format, reads the module as
Markdown.

| Type | Role | Typical handling |
| --- | --- | --- |
| `intent` | Product or domain intent and decisions | Shown with `SPEC.md` |
| `skill` | Instructions and optional resources for a kind of work | Agent Skills loading: catalog, body on activation, resources on reference |
| `behavior` | What must be true of delivered work, with a recovery path | Shown to the implementer; judged after delivery by an independent judge |
| `evaluation` | Checks bound to success criteria | Run by the consumer outside the implementer's reach |
| `policy` | What is required, permitted, or forbidden while working | Shown first; enforceable parts compiled to environment controls |
| `reference` | Supporting facts and source material | Listed by description; opened on request |
| `implementation-profile` | One way to build the destination | Selected profile shown during implementation |
| `design` | Named design values (color, type, spacing, radii, strokes, motion) | Values compiled to a theme and checked exactly; look rules stay in behaviors |
| `asset` | Files placed as they are: logos, icons, images, video, fonts | Copied into the realization with licence and alt text kept |
| `fixture` | Synthetic files for tests, previews, and demos | Used for tests and previews; never treated as real data |
| `connection` | An MCP server, HTTP API, or event stream to bind | Suggested to the adopter; bound, scope-checked, and listed as "what this needs" |
| `environment` | What the machine needs: OS, toolchains, services, hardware | A sandbox or image picked or provisioned before the build; "blocked, needs X" when it cannot be |
| `dependency` | Libraries and the package manager the code is meant to use | Installed in the same stack; imitated in another one |

Canonical file names are singular when the module is one thing
(`BEHAVIOR.md`, `CONNECTION.md`) and plural when it is a set read together
(`ASSETS.md`, `FIXTURES.md`, `DEPENDENCIES.md`). Either form validates.
`SKILL.md` is the one required name, because Agent Skills fixes it, and
`EVAL.md` stays accepted for evaluations. A file that carries another type's
canonical name, such as a behavior stored as `POLICY.md`, validates with a
warning.

Which package manager the code uses belongs in a dependency module's
`manager`. An environment module may also list that manager as a toolchain to
install ("pnpm 10 is suggested"). Either is acceptable; both are hints.

## Formats

The protocol ships one standard format per built-in type, named
`dev.seedspec.<type>`.
Use them by default. Declare one to have `seedspec validate` check the content
with the tool's own schema:

```yaml
context_modules:
  - id: card-text-fits
    type: behavior
    description: Long text wraps inside its card.
    path: context-modules/card-text-fits/BEHAVIOR.md
    format: { id: dev.seedspec.behavior, version: "0.4" }
```

```markdown
---
name: card-text-fits
description: Long card text wraps inside its card at 11 pt or larger.
format: dev.seedspec.behavior/0.4
strength: should
applies-when: A prompt in the list has more than 40 characters.
---
# Card text fits

## Outcome

- Every long prompt wraps onto several lines inside its own card.

## Recovery

Name the card whose text does not fit. Change only that card, then render the
page again and look at it.
```

- `strength` is the author's intended strength: `must`, `should`, or `may`
  (default `must`). What a consumer does with it is its own choice.
- `applies-when` states the condition in words. Give each clause with its own
  condition its own behavior, or state the condition in the clause ("shows a
  dash only when the denominator is zero"). Otherwise a clause rides along
  when its sibling applies.
- The body has `## Outcome` and `## Recovery`, and may have
  `## Known failures` and `## Judge`. `## Judge` is opaque to validation in
  `dev.seedspec.behavior/0.4`; its content belongs to whichever judge reads it.
- `name` is a hint. It need not equal the directory name, so a behavior can
  sit in `context-modules/hubspot-ui/` or a grouping directory.
- The owner's facts win over vendor behaviors, including `must`s and
  conflicts the owner never named. The owner overrides a vendor module,
  `must` included, only with an `overrides` entry
  (`module: <bundled-package-id>/<module-id>`, `reason`) in an intent module
  of the root package that declares `dev.seedspec.intent`. `overrides` in
  any other module fails validation. An implementer's quote of the owner can
  raise a conflict; it never overrides by itself.
- A design module (`dev.seedspec.design`) keeps one token file per mode under
  `tokens/`, each a strict profile of DTCG 2025.10. Each token can say where it shows in
  `$extensions["dev.seedspec.binding"]`, by the part names the spec uses. Run
  `seedspec design-table <DESIGN.md> --write` after editing tokens; validation
  fails when the table in `DESIGN.md` is stale.
- Typed tokens cover exact values: colors, sizes, radii, strokes, type. Layout,
  anatomy, and number or date formats are behavior facts. A harness checks
  both.

Skills and design token files are strict profiles of Agent Skills 1 and DTCG
2025.10, so they stay valid for tools that read those standards. A skill can
declare the upstream ID `io.agentskills.skill`, with a warning. See "Where our
formats come from" in `protocol.md`. IDs starting with `dev.seedspec.` are
reserved: one that is not built in is an error, not an unknown format.

To bring your own format, bundle its JSON Schema under `formats/` and point
`format.path` at it. Add `url` for readers and, if the format's owner
publishes one, pin `format.digest`. `seedspec validate` checks the module
against the bundled schema offline and lists it as self-declared
(unverified): the schema shows the module is consistent, not who wrote the
format, and validation checks only what the schema covers. A bundled schema
cannot replace a built-in format. A format with no schema is listed as unknown
and read as Markdown.
`packages/protocol/conformance/fixtures/module-formats` has one valid module
of each type.

## Judging behaviors

Protocol 0.7 does not define how behaviors are judged. The informative
[harness guidance](harness-guidance.md) collects what we have tried. It is
experimental and untested.

## Without native support

An agent with no SeedSpec harness reads the package directly. The static
`seedspec` skill (`seedspec skill install --seedspec`) tells it what a package
is, what each module type usually holds, and which commands list and read
modules (`seedspec module list`, `seedspec module show`). Only skill modules
are installed as skills, and only by name (`seedspec skill install <package>
<module>`). Other types are not turned into skills: the agent reads them where
they are and decides how to use them. Without a harness:

- nothing judges the delivery independently, so the agent checks its own work;
- `strength` and `applies-when` are advice the agent chooses to follow;
- nothing runs evaluations outside the builder's reach or enforces policies;
- precedence and owner overrides are the agent's to apply.

The implementing agent reads module content and judges it for itself.
Visibility is not mutation, installation, or execution. Non-primary
module bodies are fixed inputs to ordinary authoring: inspect, do not
rewrite as a side effect of editing the spec.

Authors choose what to include. Do not fill modules for appearance.
