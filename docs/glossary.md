# Glossary

> Informative. Normative shapes are in the protocol specification.

## Package

- **SeedSpec package**: a folder whose entrypoint is `SPEC.md` (with optional
  base manifest `seedspec.yaml`; frontmatter wins), or a standalone single-file
  Markdown specification.
- **digest**: lowercase `sha256:` of authored portable bytes. Identifies
  content. Does not prove publisher, safety, or quality.
- **kind**: optional shape hint. Does not change validity or composition.
- **target_protocol**: optional family label, `"0.7"`, `"0.6"`, or `"0.5"`. The
  package is validated under that family's rules. The installed runtime
  supplies the exact schema.

## Meaning

- **destination / intent**: outcomes, invariants, authority, and latitude
  in the `SPEC.md` prose.
- **configuration**: selectable inputs (primitive, array, or structured object
  with optional JSON Schema) with behavioral effect. An example is not a
  selection.
- **prerequisite**: a declared external system, access level, and fallback hint
  for adopter readiness review. Not credentials or proof of access.
- **preview**: optional synthetic sample inputs (`configuration` and/or `data`)
  for visual previews and configuration binding checks. Never adopter selections
  or real data.
- **derived_from**: optional descriptive metadata coordinate naming parent
  SeedSpec package ID, version, and digest. Does not prove lineage or
  licensing.
- **success criterion**: an acceptance claim. An anchor traces prose to a
  criterion. Neither is verification evidence.
- **capability**: package-local observable behavior. Not a dependency
  graph. Not proof that current code has the behavior.
- **task**: ordered implementation guidance. Advisory. Not a workflow the
  protocol runs. Completing tasks does not prove success.
- **context module**: supporting readable material referenced by package path
  or embedded inline. Visibility is not mutation or execution. Its type and
  file name are the author's hints; a consumer judges the content.
- **host-defined type**: a module type containing a period, such as
  `canvasview.template`. Hosts that know it handle it; everyone else reads
  the module as Markdown.
- **linked file**: an external file a package pins by `sha256:` digest,
  size, URLs, licence, and source commit in root `linked_files`, instead of
  including its bytes. A digest match establishes identity, not origin.
- **implementation profile**: a context module describing one legitimate
  way to realize the intent. Selecting it does not prove compatibility.
- **bundled child**: another package included by exact id, version,
  digest, and path or inline `SPEC.md`. Optional children are project selection.

## Claims

- **validity**: the bytes are a well-formed package for one runtime
  release.
- **quality**: the spec captures intended meaning without inventing or
  overconstraining.
- **verification**: independent evidence that this digest held up in some
  environment.

## Actors

- **author**: owns package meaning.
- **adopter**: chooses configuration, optional children, and profile for
  one project. Those choices live outside the package.
- **implementing agent**: realizes the destination under the adopter's
  direction, inspecting actual code and environment.

## Project state

- **project**: adopter selections bound to a package path and digest.
  Must not be written into the package.

Do not use **applied intent**, **resolved handoff**, **capability
contract**, or **profile state** as protocol terms.
