# SeedSpec language 0.7

SeedSpec packages combine authored specification prose with optional structured
declarations. The prose preserves intent for any capable reader. The structure
supports deterministic validation, composition, and inspection.

## Authority

`SPEC.md` is the package entrypoint and primary authored specification. Its
Markdown body is authoritative prose. Its YAML frontmatter has final manifest
authority.

Root `seedspec.yaml` is an optional base manifest in directory packages. It
does not compete with `SPEC.md`. Frontmatter values override it through the
merge rules in the protocol specification.

A single-file SeedSpec package is a standalone Markdown document carrying its
own complete frontmatter and prose, with no sibling manifest or external file
references.

README files, format documentation, context modules, synthetic previews,
generated views, and receipts do not become manifest authority.

## Provenance

Package meaning is interpreted with:

- package ID;
- package version;
- package digest; and
- source location.

The digest protects authored bytes. A normalized manifest does not replace the
sources that produced it. Optional `metadata.derived_from` records declarative
lineage to one or more parent packages by ID, version, and digest.

Bundled packages keep independent identity and provenance whether referenced by
package path or embedded inline. A parent records a child coordinate. It does
not absorb the child's declarations.

## Structured roles

- Configuration declares selectable inputs, including structured object and
  JSON Schema shapes.
- Prerequisites declare external system and access hints for adopter readiness
  review.
- Preview supplies synthetic sample inputs for rendering previews and checking
  configuration bindings.
- Success criteria declare acceptance claims.
- Success anchors connect claims to supporting specification prose.
- Capabilities identify observable package functionality.
- Tasks provide ordered implementation guidance.
- Context modules provide addressable supporting material, either by package
  path or inline.
- A context module's type and file name are the author's hints; a consumer
  judges the content.
- Implementation profiles are selectable context modules.
- Linked files pin external files by digest instead of including them.
- Formats describe optional deeper interpretation of context.
- Extensions isolate experimental data from protocol-owned fields.

Structured declarations improve tooling. Their absence does not remove the
meaning of ordinary specification prose.

## Processing

A conforming tool:

1. Locates root `SPEC.md` in a directory package, or reads a standalone
   single-file Markdown specification.
2. Reads optional root `seedspec.yaml` when validating a directory package.
3. Parses `SPEC.md` frontmatter.
4. Merges frontmatter over the base manifest.
5. Validates the authored manifest.
6. Expands declared sections in order.
7. Validates the normalized manifest, configuration schemas, synthetic preview
   bindings, and references.
8. Validates bundled children independently, whether referenced by path or
   embedded inline.
9. Computes package digests from authored bytes.
10. Reports resolved values and provenance.

Tools must not fetch format URLs, resolve remote JSON Schema references, probe
external prerequisites, or execute package content during this process.

## Claim boundaries

Validation establishes structural validity for one exact runtime release. It
does not prove:

- that the prose is complete;
- that the author controls a namespace;
- that recorded `derived_from` lineage or licensing is accurate;
- that external prerequisites are reachable or authorized;
- that synthetic `preview` content contains no real data;
- that a capability is useful;
- that an implementation satisfies the package;
- that evidence is trustworthy; or
- that remote documentation is safe.

Verification requires evidence independent of the claim being verified.
