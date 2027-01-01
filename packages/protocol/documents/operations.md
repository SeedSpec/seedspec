# SeedSpec Protocol 0.7 operations

The protocol defines four package operations. Each operation is offline and
treats package content as untrusted input.

Each protocol operation accepts a package directory, a standalone single-file
Markdown specification, or a UTF-8 single-file specification stream (`-` in the
CLI).

## `validate`

For a directory package, read `SPEC.md`, optional `seedspec.yaml`, referenced
section files, context entrypoints, format documentation, and bundled children.
For a single-file package, read only that file or stream and reject external
file references. Resolve and validate the package, its configuration schemas,
its synthetic `preview` configuration bindings, its success anchors, its local
structured references, its `linked_files` declarations and bundled provenance
statements, context module content against the built-in or bundled schema of
any format it declares, and its bundled children, each under the rules of the
family its `target_protocol` names. Write nothing. Return stable diagnostics on
failure. A valid package can also carry warnings and info, such as an unknown
module type or a file name that is another type's canonical name; they never
make the package invalid.

Validation never executes scripts, fetches URLs (including `linked_files`
URLs and connection servers), or connects to external systems.

## `digest`

Validate the package. Return its lowercase `sha256:` content digest. Identical
portable paths and file bytes produce the same digest. Timestamps, permissions,
and empty directories do not affect it.

Compute the digest for a directory package as follows:

1. Collect every regular file below the package root. Do not follow symbolic
   links.
2. Express each relative path as portable ASCII with `/` separators and no
   package-root prefix. A path segment may start with `.` only inside a module
   root of a package that targets 0.7, or of a bundled child that allows it.
3. Sort the paths by their unsigned UTF-8 bytes in ascending lexical order.
4. Hash each file's bytes with SHA-256. Encode that hash as 64 lowercase ASCII
   hexadecimal characters. Do not normalize the file bytes.
5. For each sorted file, append this byte record to the aggregate input:
   `UTF8(path) || 0x00 || ASCII(file-hash) || 0x0A`.
6. Hash the aggregate input with SHA-256. Return `sha256:` followed by the 64
   lowercase hexadecimal characters of that hash.

Compute the digest for a single-file package (including a direct Markdown file
path, a stdin stream, or an inline `bundled_packages` entry) using the same
algorithm over the single record with relative path `SPEC.md` and the exact
unnormalized UTF-8 bytes of the specification. Consequently, a standalone file,
a stdin stream with identical bytes, an inline bundled package with identical
bytes, and a directory containing only `SPEC.md` with identical bytes all
produce the same digest.

Reject symbolic links, non-regular files, non-portable paths, dot paths outside
the module roots that allow them, and paths that collide after ASCII case
folding. The conformance suite supplies fixed package
digest vectors for independent implementations.

## `inspect`

Validate the package. Return normalized declarations, source paths, overrides,
section expansion, success anchors, unanchored criteria, and bundled-child
provenance. Write nothing.

Inspection reports authored structure. It does not certify semantic quality.
Conformance compares the resolved manifest and portable projections of source,
override, section, anchor, and bundled-package provenance.

## `flatten`

Validate the package. Emit one `SPEC.md` containing normalized frontmatter and
the original Markdown body. Include the source package digest in a YAML
comment.

The flattened package must resolve to the same manifest as the source package.
Its Markdown body must preserve the original body bytes.

By default, flattening removes dependence on `seedspec.yaml` and external
section files for manifest resolution. It does not inline file-based
context-module or bundled-package content unless `--inline` is requested. With
`--inline`, tooling embeds eligible file-based context modules and bundled
packages into `inline` fields and fails rather than silently dropping companion
files.

Review flattened output before it replaces authored sources.

## Runtime tooling

These commands use the 0.7 package structure. They are not protocol conformance
operations. Validation still does not prove implementation conformance.

### `check`

Validate the package. Report success criteria, anchors, evaluation modules,
declared prerequisites, and which claims are enforceable.

Without evidence, `check` is an authoring preview. Unanchored or unenforceable
criteria are review warnings unless `--strict` is set.

With `--evidence <file>` or `--evaluate <script> --workspace <dir>`, `check`
binds independent evidence to criterion IDs. The evaluator is supplied by the
caller and runs outside the package. Package files are not executed.

Implementing-agent evidence can report coverage. It cannot certify
verification. Trusted runner kinds are `tool`, `independent-agent`, and
`human`.

### `lock` and `verify-lock`

Write and later verify `{id, version, digest, source}` records for packages,
with the `protocol_release` the tool validated against and the digest of each
schema a package bundles for its own formats. Built-in format schemas are
pinned by format ID and version, not locked. A lockfile pins bytes. It is not
a marketplace.

### `get`

Copy a local package to an output directory only when its digest matches.

### `preview`

Serve the check report as a local page. Optional `--evaluate` and
`--workspace` show trusted evidence for a realization.

### `init`

Write a minimum `SPEC.md` with `id`, `name`, and `version`. Kind is omitted.
Do not write project state inside the package.

### `skill`

Print or copy the consumer implementation skill. It tells an agent to read
`SPEC.md`, call `seedspec check`, and not certify verification from its own
judgment.

### `project`

Write adopter selections to a workspace file, default `.seedspec/project.yaml`.
The file records package path and digest, configuration values (including
structured objects validated against declared JSON Schemas), an
implementation-profile module id, and enabled optional bundled packages.

Project state must live outside the package. Paths that start with `.` are not
portable package paths, and writing selections into the package would change
its digest.

## Deferred protocol operations

Authoring, resolution, preparation, and verification are not protocol
operations. A later family would define new operations rather than restore
earlier experimental APIs.
