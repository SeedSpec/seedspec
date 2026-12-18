# Versioning

> Informative. Family-to-family compatibility is project strategy, not a
> protocol guarantee. See the repository [README](../README.md).

Keep these identities separate even when a UI shows one number:

| Identity | What it names |
| --- | --- |
| Protocol family | `target_protocol` when present |
| Exact runtime / schema | The installed contract that accepted the package |
| Package version | The author's `version` in `SPEC.md` |
| Package digest | The exact authored bytes |

A shared family does not mean two exact runtimes are interchangeable.
While the protocol is experimental, patch releases can change accepted
structure. Revalidate after a runtime change.

## Compatibility policy

- A runtime accepts its own family and the previous one. A 0.6 runtime
  validates `target_protocol: "0.5"` packages under 0.5 rules, so published
  0.5 packages keep working without changes. Older families must be
  reauthored.
- Package digests never depend on the runtime. A runtime upgrade cannot change
  the digest of unchanged bytes, so locks keep verifying.
- A patch release fixes defects. It does not add required fields, remove
  accepted structure, or change what a format version means.
- A built-in format version is never changed in place. A breaking change gets
  a new format version, and the runtime keeps accepting the old one for the
  rest of the family.
- Deprecations are announced in the changelog one family before removal.

Do not put project state, receipts, or verification results in the
package version. Those are different objects.
