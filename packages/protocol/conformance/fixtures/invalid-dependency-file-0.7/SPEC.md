---
id: example.invalid-dependency-file-0-7
name: Invalid module
version: "1.0.0"
target_protocol: "0.7"
context_modules:
  - id: m
    type: dependency
    description: A module that does not match its format.
    path: context-modules/m/DEPENDENCIES.md
    format: { id: dev.seedspec.dependency, version: "0.1" }
---
# Invalid
