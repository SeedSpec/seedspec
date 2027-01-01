---
name: build-host
description: The build-host machine.
format: dev.seedspec.environment/0.1
needs:
  os: [linux]
  host:
    gpu: { cores: 2, vram: "8gb" }
image: dev-image
---
# build-host

Host needs are hints.
