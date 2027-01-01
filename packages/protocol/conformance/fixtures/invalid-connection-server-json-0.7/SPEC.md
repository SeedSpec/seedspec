---
id: example.invalid-connection-server-json-0-7
name: Invalid module
version: "1.0.0"
target_protocol: "0.7"
context_modules:
  - id: m
    type: connection
    description: A module that does not match its format.
    path: context-modules/m/CONNECTION.md
    format: { id: dev.seedspec.connection, version: "0.1" }
---
# Invalid
