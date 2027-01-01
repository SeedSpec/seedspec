---
name: build-host
description: The build-host machine.
format: dev.seedspec.environment/0.1
needs:
  os: [linux]
  host:
    cpus: 4
    memory: "8gb"
    storage: "32gb"
    gpu: optional
  hardware:
    - A GPU with Vulkan 1.3 when rendering previews
image: dev-image
---
# build-host

Host needs are hints.
