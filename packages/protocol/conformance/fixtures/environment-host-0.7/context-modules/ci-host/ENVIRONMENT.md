---
name: ci-host
description: The ci-host machine.
format: dev.seedspec.environment/0.1
needs:
  os: [linux]
  host:
    memory: "512mb"
    storage: "1073741824"
    gpu: false
---
# ci-host

Host needs are hints.
