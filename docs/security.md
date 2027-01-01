# Security

> Informative. Protocol validity is not a security endorsement.

Packages are untrusted input.

## What a runtime must not do

- Execute package content because it was discovered, selected, or
  validated.
- Fetch URLs while validating.
- Treat a digest as publisher identity, safety, or quality.
- Write adopter selections into the package.
- Accept credentials, tokens, or secrets as package bytes.

## Paths and parsing

Resolve every package path inside the package root. Reject traversal,
absolute paths, symlinks, and duplicate YAML keys. Parse YAML as data,
not as executable tags.

## Hidden files

A 0.7 package may carry dot paths, such as `.devcontainer/` or
`.tool-versions`, inside a module root only; they are refused at the package
root and everywhere else. Validation counts them in the content report
(`Hidden files (dot paths)`), and `--verbose` lists each one with its module,
so a reviewer sees them. A hidden file is material like any other: carrying
it never authorizes running it.

## Binary and executable contents

A package may contain binary files, executables, and archives. Validation
reports them as warnings, never as errors, and never changes validity or the
`check` status. The reference tooling detects them from file bytes only: a
binary file has a NUL byte or is not valid UTF-8; an executable is a binary
file with an ELF, Mach-O, PE or MZ, WebAssembly, or Java class header; an
archive's contents are not inspected. File names are hints and permission
bits are not covered by the digest, so neither is used. A text file that
starts with `#!` is a script, which is source. A host may turn these warnings
into its own policy.

## Linked files

A package may link files by digest through `linked_files` instead of
including them. Including or linking a file never authorizes downloading or
running it. Before using a linked file, check its size and digest; a match
proves identity only. Source, commit, and licence are declarations until a
verified provenance statement or a reproduced build confirms them. Run linked
code sandboxed, with no ambient credentials.

Connection and linked-file declarations never hold credentials, tokens, or
signed or expiring URLs.

## External effects

A package may *describe* intended state in another system. Validation,
profile selection, and project readiness do not authorize sign-in,
writes, messages, spend, or data changes. Direction for those acts is
environment policy, at action time.

## Digest

The digest detects byte substitution. It does not authenticate a
publisher. Namespacing, when used, reduces accidental collision. It does
not prove ownership.

## Release provenance

First-party release artifacts carry build provenance. It is separate from
package provenance, which names a bundled package's id, version, and digest.

- The `@seedspec/protocol`, `@seedspec/runtime`, and `@seedspec/cli` npm
  packages carry SLSA v1 provenance from trusted publishing. Check them with
  `npm audit signatures`.
- From 0.6.1, the exact schema files, `module-formats.json`,
  `protocol-release.json`, and `release.json` of each release carry a GitHub
  artifact attestation (SLSA v1 provenance) and are attached to the GitHub
  release for the tag. The copies under
  `https://seedspec.dev/releases/<release>/` are the same bytes.

Verify a downloaded file with:

```sh
gh attestation verify <file> --repo SeedSpec/seedspec
```

A pass establishes identity and build origin: the file's SHA-256 digest is a
subject of a signed provenance statement from a GitHub Actions run in
`SeedSpec/seedspec`, naming the workflow, ref, commit, and runner that
produced it. It does not establish that the schema is correct, complete, or
safe, that a package validating against it is trustworthy, or that a URL
will keep serving those bytes. Attestations for releases tagged before the
attestation workflow existed, such as 0.6.1, name the `main` commit that
ran the workflow rather than the release commit. See
[RELEASING](../RELEASING.md#6-attest-the-protocol-release-assets).
