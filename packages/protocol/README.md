# `@seedspec/protocol`

Schemas, normative documents, release metadata, and the offline conformance
bundle for SeedSpec Protocol 0.7 (draft, unreleased).

```bash
npm install @seedspec/protocol
```

```js
import {
  conformanceBundlePath,
  conformanceSuiteVersion,
  protocolDocumentDirectory,
  protocolPackageVersion,
  protocolRelease,
  protocolReleaseDigest,
  protocolReleasePath,
  protocolSchemaNames,
  protocolVersion,
  schemaDirectory,
  acceptedProtocolFamilies,
  familySchemaDirectory
} from "@seedspec/protocol";
```

`protocolVersion` is the family. `protocolRelease.release_id` is the exact
release. `protocolReleaseDigest` is the digest of `protocol-release.json`.
`schemaDirectory` and `protocolDocumentDirectory` are on-disk paths in this
package. `conformanceBundlePath` is the digest-pinned suite.

Protocol 0.7 requires `SPEC.md` (or a standalone single-file Markdown spec).
Directory packages accept optional root `seedspec.yaml` as a base manifest.
Required package fields are `id`, `name`, and `version`. `kind` is optional.
This release also validates packages that target `"0.6"` and `"0.5"` under
their own rules. `acceptedProtocolFamilies` lists the families, and
`familySchemaDirectory(family)` returns the schemas for one of them: the exact
0.6.3 schemas ship unchanged in `schemas/v0.6/` and serve both 0.6 and 0.5.

Schemas are exported under `@seedspec/protocol/schemas/v0.7/` and, for earlier
families, `@seedspec/protocol/schemas/v0.6/`. Normative
documents are exported under `@seedspec/protocol/documents/`. The conformance
suite source is `conformance/` in this package; the digest-pinned bundle is
`conformance-bundle.json`.

The package is experimental. Pin exact versions and revalidate packages after
every update.
