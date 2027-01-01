---
name: dev
description: A Linux container with Node 24 and pnpm, plus Postgres for tests.
format: dev.seedspec.environment/0.1
needs:
  os: [linux]
  arch: [amd64, arm64]
  toolchains:
    - { name: node, version: "24" }
    - { name: pnpm, version: "10" }
  system_packages:
    - { name: ffmpeg, manager: apt }
  services:
    - { name: postgres, version: "17" }
  hardware: [No GPU needed]
files:
  - { path: devcontainer.json, standard: devcontainer }
image: dev-image
---
# Development environment

Open the project in the Dev Container, or use the prebuilt image.
