# SeedSpec

SeedSpec is an experimental package format for portable, agent-readable
product specifications and supporting materials that help guide
implementations.

Every package starts with `SPEC.md`. Its Markdown body carries authored intent.
Optional YAML frontmatter exposes selected semantics to tools. An optional root
`seedspec.yaml` can supply a base manifest; frontmatter has final authority.

Context modules are supporting Markdown that travels with the package: skills,
evaluations, policies, implementation profiles, and other readable context.

A package may nest other SeedSpec packages. Each child keeps its own identity,
version, and digest.

Context modules are not a second spec. Nested packages may be optional in the
parent; selecting them is project state and does not change the parent digest.

Validation establishes structure and content identity. It does not prove that
the specification is complete or that an implementation satisfies it.

## Documentation

Normative:

- [Language](docs/01-language.md)
- [Protocol](docs/protocol.md)
- [Operations](docs/operations.md)
- [Conformance suite](packages/protocol/conformance/cases.yaml)
- [`seedspec.schema.json`](packages/protocol/schemas/v0.7/seedspec.schema.json)

Informative. These explain what may enter a package. They add no
requirements beyond the protocol.

- [Architecture](docs/architecture.md)
- [Principles](docs/principles.md)
- [Glossary](docs/glossary.md)
- [Why structure](docs/semantic-structure.md)
- [Use cases](docs/use-cases.md)
- [Evaluations](docs/evaluations.md)
- [Security](docs/security.md)
- [Versioning](docs/versioning.md)
- [Composition](docs/composition.md)
- [Capabilities](docs/capabilities.md)
- [Implementation profiles](docs/implementation-profiles.md)
- [Context modules](docs/context-modules.md)
- [Harness guidance (experimental)](docs/harness-guidance.md)

## Commands

Use the npm package name `@seedspec/cli` with `npx`. If the installed
`seedspec` binary is on your `PATH`, use it in place of `npx @seedspec/cli`.

Start by reading `SPEC.md`. For a directory package, inspect the directory,
not its `SPEC.md`. A standalone Markdown file cannot reference sibling files.

```bash
npx @seedspec/cli inspect ./package  # directory
npx @seedspec/cli inspect ./portable.md  # standalone file
```

Human output lists optional references when present. Consider only those
relevant to the current request. Read selected paths relative to the
package root, or use `--json` to find inline Markdown and full module
metadata under `context_modules`.

Other examples:

```bash
npx @seedspec/cli init ./package
npx @seedspec/cli validate ./package
npx @seedspec/cli digest ./package
mkdir -p ./flattened
npx @seedspec/cli flatten ./package --output ./flattened/SPEC.md
npx @seedspec/cli flatten ./package --inline --output ./portable.md
npx @seedspec/cli validate ./portable.md
npx @seedspec/cli check ./package
npx @seedspec/cli preview ./package
npx @seedspec/cli project ./package
npx @seedspec/cli lock ./package
npx @seedspec/cli module list ./package
npx @seedspec/cli skill install --seedspec --harness claude-code
npx @seedspec/cli conformance
```

`validate`, `digest`, `inspect`, and `flatten` are protocol operations. The
rest is first-party tooling around that contract. Repository checks are in
[CONTRIBUTING.md](CONTRIBUTING.md).

## Protocol families

A family is an independent contract. A runtime accepts its own family and the
earlier families its release lists: the 0.7 draft validates
`target_protocol: "0.6"` and `"0.5"` packages under their own rules, and
earlier runtimes reject 0.7 packages. There is no automatic migration; see
[Migrating from 0.6 to 0.7](docs/versioning.md#migrating-from-06-to-07).

Optional `target_protocol` names the intended family. The installed runtime
supplies the exact schema. While the protocol is experimental, a patch
release can change accepted structure. Revalidate after every runtime update.

## Intentionality Software

<a href="https://intentionality.software">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/intentionality-software-dark.png" />
    <img src=".github/assets/intentionality-software-light.png" alt="Intentionality Software" width="200" />
  </picture>
</a>

*Thoughtful tools for meaningful work.*

- **[CanvasView](https://canvasview.dev)** — Shared canvases for teams and agents.
- **[SeedSpec](https://seedspec.dev)** — Portable spec protocol for AI agents.
- **[mayotray](https://mayotray.dev)** — Headless engines for apps and agents.
- **[Bedstone](https://bedstone.dev)** — Self-hosted cryptographic artifact repositories.

## License

[Apache-2.0](LICENSE)
