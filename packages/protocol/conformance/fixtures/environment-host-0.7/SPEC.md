---
id: example.environment-host
name: Host requirements
version: "1.0.0"
target_protocol: "0.7"
context_modules:
  - id: build-host
    type: environment
    description: What the build-host machine needs.
    path: context-modules/build-host/ENVIRONMENT.md
    format: { id: dev.seedspec.environment, version: "0.1" }
  - id: render-host
    type: environment
    description: What the render-host machine needs.
    path: context-modules/render-host/ENVIRONMENT.md
    format: { id: dev.seedspec.environment, version: "0.1" }
  - id: ci-host
    type: environment
    description: What the ci-host machine needs.
    path: context-modules/ci-host/ENVIRONMENT.md
    format: { id: dev.seedspec.environment, version: "0.1" }
linked_files:
  - id: dev-image
    name: Prebuilt development image
    version: "2027.01.1"
    media_type: application/vnd.oci.image.index.v1+json
    digest: sha256:9999999999999999999999999999999999999999999999999999999999999999
    size: 1609
    urls: [https://ghcr.io/v2/example/deal-card-dev/manifests/sha256:9999999999999999999999999999999999999999999999999999999999999999]
    license: MIT AND Apache-2.0
    source:
      repository: https://github.com/example/deal-card
      commit: cccccccccccccccccccccccccccccccccccccccc
      path: .devcontainer
  - id: sample-fonts
    version: "3.0"
    media_type: application/zip
    digest: sha256:8888888888888888888888888888888888888888888888888888888888888888
    size: 20480
    urls: [https://example.com/sample-fonts-3.0.zip]
    license: NOASSERTION
    source:
      repository: https://github.com/example/sample-fonts
      commit: dddddddddddddddddddddddddddddddddddddddd
    optional: true
---
# Host requirements
