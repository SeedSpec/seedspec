---
id: example.module-types
name: Module types
version: "1.0.0"
target_protocol: "0.7"
capabilities:
  items:
    - id: card
      name: Card
      description: Shows a deal.
context_modules:
  - id: brand-assets
    type: asset
    description: Logo for the card header.
    path: context-modules/brand-assets/ASSETS.md
    format: { id: dev.seedspec.asset, version: "0.1" }
  - id: sample-deals
    type: fixture
    description: Fictional deals for tests and previews.
    path: context-modules/sample-deals/FIXTURES.md
    format: { id: dev.seedspec.fixture, version: "0.1" }
  - id: crm
    type: connection
    description: The CRM MCP server.
    path: context-modules/crm/CONNECTION.md
    format: { id: dev.seedspec.connection, version: "0.1" }
  - id: dev
    type: environment
    description: What the build machine needs.
    path: context-modules/dev/ENVIRONMENT.md
    format: { id: dev.seedspec.environment, version: "0.1" }
  - id: libraries
    type: dependency
    description: Suggested npm packages.
    path: context-modules/libraries/DEPENDENCIES.md
    format: { id: dev.seedspec.dependency, version: "0.1" }
  - id: empty-states
    type: fixture
    description: An unformatted inline fixture note.
    inline: |
      Use an empty list for the empty state.
linked_files:
  - id: dev-image
    name: Prebuilt development image
    version: "2027.01.1"
    media_type: application/vnd.oci.image.index.v1+json
    digest: sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
    size: 1024
    urls: [https://ghcr.io/v2/example/deal-card-dev/manifests/sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb]
    license: MIT
    source:
      repository: https://github.com/example/deal-card
      commit: cccccccccccccccccccccccccccccccccccccccc
      path: .devcontainer
      tag: v2027.01.1
    provenance:
      - format: https://slsa.dev/provenance/v1
        path: provenance/dev-image.intoto.jsonl
        digest: sha256:5a18ffd92d11ff7433c38ea07e1bf9c3549f445e6a35d76753f9b32514d97f59
    capabilities: [card]
  - id: card-engine
    version: "1.4.2"
    media_type: application/gzip
    digest: sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd
    size: 812345
    urls: [https://example.com/card-engine-1.4.2.tgz]
    license: Apache-2.0
    source:
      repository: https://github.com/example/card-engine
      commit: eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee
    members:
      - path: dist/engine.wasm
        media_type: application/wasm
        digest: sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff
        size: 801234
    optional: true
---
# Module types

Every new built-in type with its format, and files linked by digest.
