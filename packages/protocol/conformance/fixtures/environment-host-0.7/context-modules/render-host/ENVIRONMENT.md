---
name: render-host
description: The render-host machine.
format: dev.seedspec.environment/0.1
needs:
  os: [linux]
  host:
    gpu: { cores: 1, memory: "8gb" }
---
# render-host

Host needs are hints.
