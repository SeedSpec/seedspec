---
name: card-libraries
description: The npm packages the card code is written against.
format: dev.seedspec.dependency/0.1
ecosystem: npm
manager: pnpm
suggested:
  - { name: "@example/card-engine", version: "1.4.2", linked_file: card-engine-wasm }
  - { name: react, version: "^19.0.0" }
---
# Card libraries

In another stack, use an engine that does the same job; the linked Wasm build
is what this package was realized with.
