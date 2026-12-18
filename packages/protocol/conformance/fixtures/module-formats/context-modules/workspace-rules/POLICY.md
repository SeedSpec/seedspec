---
format: dev.seedspec.policy/0.3
name: workspace-rules
description: Keep the person's list and work offline.
rules:
  - id: keep-list
    strength: must
    rule: Do not change studio.csv.
    enforce: { protect: [studio.csv] }
  - id: offline
    strength: must
    rule: Do not use the network.
    enforce: { network: deny }
  - id: no-curl
    strength: should
    rule: Do not call curl or wget.
    enforce: { deny_exec: [{ regex: "\b(curl|wget)\b", label: network tool }] }
---
# Workspace rules

These rules hold for the whole session.
