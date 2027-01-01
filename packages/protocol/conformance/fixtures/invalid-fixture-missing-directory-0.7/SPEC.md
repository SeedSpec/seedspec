---
id: example.invalid-fixture-missing-directory-0-7
name: Invalid module
version: "1.0.0"
target_protocol: "0.7"
context_modules:
  - id: m
    type: fixture
    description: A module that does not match its format.
    path: context-modules/m/FIXTURES.md
    format: { id: dev.seedspec.fixture, version: "0.1" }
---
# Invalid
