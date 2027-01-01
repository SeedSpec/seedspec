---
id: example.dependency-unknown-linked-file
name: A suggested package with an unknown linked file
version: "1.0.0"
target_protocol: "0.7"
context_modules:
  - id: card-libraries
    type: dependency
    description: The npm packages the card code is written against.
    path: context-modules/card-libraries/DEPENDENCIES.md
    format: { id: dev.seedspec.dependency, version: "0.1" }
linked_files:
  - id: card-engine-wasm
    name: Card engine Wasm build
    version: "1.4.2"
    media_type: application/wasm
    digest: sha256:7777777777777777777777777777777777777777777777777777777777777777
    size: 801234
    urls: [https://registry.example.com/card-engine/-/card-engine-1.4.2.wasm]
    license: MIT
    source:
      repository: https://github.com/example/card-engine
      commit: eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee
      path: packages/engine
---
# A suggested package with an unknown linked file

The card loads the engine's Wasm build; the npm package is the suggestion, the
linked file is the exact bytes that realize it.
