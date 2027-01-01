---
id: example.dot-path-context-modules
name: Dot paths in a module directory
version: "1.0.0"
target_protocol: "0.7"
context_modules:
  - id: dev-env
    type: environment
    description: What the build machine needs.
    path: context-modules/dev-env/ENVIRONMENT.md
    format: { id: dev.seedspec.environment, version: "0.1" }
---
# Dot paths

A module's own directory carries .devcontainer/ as it is.
