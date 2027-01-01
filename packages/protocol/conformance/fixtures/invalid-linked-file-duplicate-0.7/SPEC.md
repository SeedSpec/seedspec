---
id: example.invalid-linked-file-duplicate-0-7
name: Linked files
version: "1.0.0"
target_protocol: "0.7"
linked_files:
- id: engine
  version: "1.4.2"
  media_type: application/wasm
  digest: sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
  size: 10
  urls: [https://example.com/engine.wasm]
  license: MIT
  source: { repository: https://github.com/example/engine, commit: 1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a }
- id: engine
  version: "1.4.2"
  media_type: application/wasm
  digest: sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
  size: 10
  urls: [https://example.com/engine.wasm]
  license: MIT
  source: { repository: https://github.com/example/engine, commit: 1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a }
---
# Linked files
