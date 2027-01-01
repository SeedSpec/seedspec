# Context modules

> Informative. Normative rules are in `protocol.md`.

A context module is supporting material with a direct Markdown
entrypoint. It can be a skill, an eval, a policy, a profile, design
values, or other readable context.

`SPEC.md` is the destination. Modules are not a second spec.

## 0.6 shape

- Direct `path` from the package root, or `inline` Markdown content for
  single-file packages
- Closed core `type` that tells a consumer how to handle the module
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

## Formats

The protocol ships one standard format per type, named `dev.seedspec.<type>`.
Use them by default. Declare one to have `seedspec validate` check the content
with the tool's own schema:

```yaml
context_modules:
  - id: card-text-fits
    type: behavior
    description: Long text wraps inside its card.
    path: context-modules/card-text-fits/BEHAVIOR.md
    format: { id: dev.seedspec.behavior, version: "0.3" }
```

```markdown
---
name: card-text-fits
description: Long card text wraps inside its card at 11 pt or larger.
format: dev.seedspec.behavior/0.3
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
  0.6; its content belongs to whichever judge reads it.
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

Protocol 0.6 does not define how behaviors are judged. The informative
[harness guidance](harness-guidance.md) collects what we have tried. It is
experimental and untested.

## Without native support

An installer can turn modules into Agent Skills for an agent that has no
SeedSpec harness. `seedspec install` writes only the types you name; every
type has a fixed template. The agent then sees the outcome, the rules, the
recovery steps, and the values, but:

- nothing judges the delivery independently, so the agent checks its own work;
- `strength` and `applies-when` become plain advice;
- the owner's intent becomes a decisions skill the agent must choose to open,
  not always-on context; vendor modules the owner's intent `overrides` are
  not installed;
- `## Judge` is never copied;
- an evaluation becomes checks the builder can read but nothing runs
  independently;
- a policy becomes rules the builder reads on demand; nothing enforces them
  or keeps them in context;
- only the implementation profile selected in project state is installed,
  and nothing checks that the work follows it.

A separate, static `seedspec` skill (`seedspec skill install`) explains to
an agent what a package is, by type, without naming any package's files.

The implementing agent reads module content and judges it for itself.
Visibility is not mutation, installation, or execution. Non-primary
module bodies are fixed inputs to ordinary authoring: inspect, do not
rewrite as a side effect of editing the spec.

Authors choose what to include. Do not fill modules for appearance.
