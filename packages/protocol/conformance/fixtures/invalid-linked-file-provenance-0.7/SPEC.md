---
id: example.invalid-linked-file-provenance-0-7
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
  provenance:
    - { format: https://slsa.dev/provenance/v1, path: provenance/engine.intoto.jsonl, digest: sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa }
---
# Linked files
