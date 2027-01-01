# What is in SPEC.md

`SPEC.md` is YAML frontmatter (the manifest) followed by a Markdown body
(the destination). Only `id`, `name`, and `version` are required. A base
`seedspec.yaml` beside it may supply part of the manifest; the frontmatter
wins. Run `seedspec inspect <package> --json` to see the resolved manifest.

| Field | What it holds | How to use it |
| --- | --- | --- |
| `id`, `name`, `version` | Identity. With the digest, it says two copies are the same package. | Cite them when you report what you built from. |
| `kind`, `description`, `metadata` | A shape hint, a summary, license and provenance. | Context only; `kind` changes no rules. |
| `target_protocol` | The SeedSpec family the package follows. | Tells the tools which rules to apply. |
| `success.criteria` | Acceptance claims, each with an id and description. The body may anchor prose to them with `[success:<id>]`. | Your work list: each criterion should end up true. |
| `configuration.variables` | Inputs the adopter chooses, with types and defaults. | Ask for or use the adopter's values; record them in `.seedspec/project.yaml`. |
| `prerequisites` | External systems, permissions, fallbacks. | Check readiness before building; raise what is missing. |
| `preview` | Synthetic sample configuration and data. | For previews only: never treat it as real data, adopter choices, or evidence. |
| `capabilities` | Observable functionality, with outcomes and linked criteria. | A map of what the result must do. |
| `tasks` | Ordered implementation guidance. | A suggested order, not a dependency graph. |
| `context_modules` | Declared modules: id, type, description, path or inline, format, applies_to. | See [module-types.md](module-types.md). |
| `bundled_packages` | Nested packages pinned by id, version, digest; some optional. | Their modules rank below the root's; optional ones apply only when the project enables them. |
| `extensions` | Namespaced data for specific tools. | Ignore what you do not recognize. |

Project state (`.seedspec/project.yaml`) holds the adopter's configuration
values, the selected implementation profile, and enabled optional packages.
It lives outside the package, so it never changes the package digest.
