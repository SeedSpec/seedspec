---
name: build-host
description: The build-host machine.
format: dev.seedspec.environment/0.1
needs:
  os: [linux]
  host:
    cpus: 4
    memory: "8GiB"
image: dev-image
---
# build-host

Host needs are hints.
