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

## Authority

The implementing agent reads module content and judges it for itself.
Visibility is not mutation, installation, or execution. Non-primary
module bodies are fixed inputs to ordinary authoring: inspect, do not
rewrite as a side effect of editing the spec.

Authors choose what to include. Do not fill modules for appearance.
