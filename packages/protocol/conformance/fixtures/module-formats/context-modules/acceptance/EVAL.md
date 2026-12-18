---
format: dev.seedspec.evaluation/0.2
name: acceptance
description: Runs the generator on the hidden lists and checks page counts.
checks:
  - id: page-count
    criterion: four-pages
    kind: command
    description: studio.pdf has exactly 4 pages.
    run: { argv: ["node", "checks/page-count.mjs", "studio.pdf", "4"], timeout_seconds: 30 }
---
# Acceptance checks

The harness runs these on a read-only copy of the delivery.
