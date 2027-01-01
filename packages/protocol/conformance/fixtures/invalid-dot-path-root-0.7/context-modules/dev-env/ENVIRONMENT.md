---
name: dev-env
description: A Dev Container with Node 24 and pnpm.
format: dev.seedspec.environment/0.1
needs:
  toolchains:
    - { name: node, version: "24" }
    - { name: pnpm, version: "10" }
files:
  - { path: .devcontainer/devcontainer.json, standard: devcontainer }
---
# Development environment

Open the project in the Dev Container in `./.devcontainer/`.
