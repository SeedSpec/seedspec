# Releasing SeedSpec

First-party protocol, runtime, and CLI artifacts share one exact release.
The protocol is experimental. Every published artifact must identify that
same release.

## Version contract

- First-party release artifacts use the exact version in `release.json`.
- The protocol family is the major/minor pair in `release.json`.
- Published package versions do not use prerelease suffixes such as `-alpha`.
- Packages authored by other publishers keep their own independent semantic
  versions. `seedspec init` writes `0.1.0` as the new package version.
- Exact schema identifiers and permanent website assets live under
  `https://seedspec.dev/releases/<release>/schemas/`.
- `https://seedspec.dev/schemas/v<family>/` is a convenient family alias. It
  is not an immutable release identifier.

## Release phases

Sweep the public surface first with `$audit-seedspec-surface`. Then:

### 1. Prepare

Update `release.json` and regenerate exact protocol artifacts:

```sh
npm run release:protocol
npm run release:verify
```

The generator copies the normative protocol documents into
`@seedspec/protocol`, records their digests beside the schema and conformance
digests, writes the conformance bundle, and creates the exact release
manifest.

### 2. Verify

```sh
npm run check
npm run release:pack
```

`release:verify` fails when first-party versions, protocol identifiers,
generated documents, schema URLs, conformance metadata, or dependency pins
drift apart.

### 3. Stage the website

The website lives in a separate repository. Copy the generated schema
directory to both:

- `public/releases/<release>/schemas/` for the immutable release
- `public/schemas/v<family>/` for the moving family alias

Do not hand-edit a schema after copying it from the protocol package.

### 4. Publish

Publish in dependency order: `@seedspec/protocol`, `@seedspec/runtime`,
`@seedspec/cli`. Then test a new temporary directory with
`npx @seedspec/cli version` and `npx @seedspec/cli conformance`.

### 5. Finalize

Tag the source commit as `v<release>`, verify the exact website URLs return
JSON rather than an application fallback, record the npm integrity values, and
publish the release notes as the GitHub release for the tag.

### 6. Attest the protocol release assets

The npm packages already carry SLSA build provenance from trusted publishing;
check them with `npm audit signatures` in a project that installs them. The
protocol release assets served from `https://seedspec.dev/releases/<release>/`
need their own attestation: the exact schema files in
`packages/protocol/schemas/v<family>/` (including `module-formats.json`),
`protocol-release.json`, and `release.json`.

After the tag and its GitHub release exist, run the attestation workflow on
the tag:

```sh
gh workflow run attest-release.yml --repo SeedSpec/seedspec \
  --ref v<release> -f tag=v<release>
```

`.github/workflows/attest-release.yml` never touches npm or the website. It:

1. Checks out the tag, requires it to be a commit on `main`, regenerates the
   release artifacts with `npm run release:protocol`, fails on any diff, and
   runs `npm run release:verify`.
2. Collects the assets with `scripts/collect-release-assets.mjs`, which
   requires the schema directory to hold exactly the files
   `protocol-release.json` lists, checks each schema's bytes against its
   manifest digest, and requires both JSON manifests in the exact form the
   website serves.
3. Attests the collected files with `actions/attest-build-provenance` (SLSA
   v1 provenance, signed through Sigstore). Only this job has `id-token: write`
   and `attestations: write`.
4. Verifies every file with `gh attestation verify`, then attaches the same
   files to the GitHub release. A file already attached with identical bytes
   is left alone; one with different bytes stops the run.

To check the collection locally before dispatching, run it against a checkout
of the tag:

```sh
git worktree add --detach ../seedspec-v<release> v<release>
node scripts/collect-release-assets.mjs --source ../seedspec-v<release> \
  --tag v<release> --out ../seedspec-v<release>-assets
```

The website copies are the same bytes, so a copy downloaded from
`seedspec.dev` verifies against the same attestation.

#### Releases tagged before the workflow existed

A tag that predates `attest-release.yml` cannot run it from the tag. Dispatch
it from `main` instead; it still checks out and verifies the tagged commit:

```sh
gh workflow run attest-release.yml --repo SeedSpec/seedspec \
  --ref main -f tag=v0.6.1
```

That provenance names `refs/heads/main` and the `main` commit that ran the
workflow, not the release commit. The link to the release commit is the
byte check against that commit's `protocol-release.json`, recorded in the
run summary but not in the signed statement. A release tagged after this
workflow is on `main` dispatches on its tag, so its provenance names the
release commit itself.

#### Verify a downloaded asset

```sh
gh attestation verify <file> --repo SeedSpec/seedspec
```

For a stricter check, add
`--signer-workflow SeedSpec/seedspec/.github/workflows/attest-release.yml` and
`--source-ref refs/tags/v<release>` (`refs/heads/main` for a backfilled
release).

A pass proves the file's SHA-256 digest is a subject of a SLSA v1 provenance
statement signed for a GitHub Actions run of the named workflow in
`SeedSpec/seedspec`, and shows the workflow ref, commit, and runner that
produced it. It does not prove that the schema is correct, complete, or safe
to rely on, that a package validating against it is trustworthy, or that a
URL will keep serving those bytes. The family alias
`https://seedspec.dev/schemas/v<family>/` serves the current release's bytes;
a pass there shows those bytes were attested, not that the alias is
immutable. See [security](docs/security.md#release-provenance).

One-time npm trusted-publisher setup and the cross-repository checklist live
in
`.agents/skills/prepare-seedspec-release/references/repository-checklist.md`.
