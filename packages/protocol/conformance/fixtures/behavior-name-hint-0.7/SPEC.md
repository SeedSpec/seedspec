---
id: example.behavior-name-hint
name: Behavior names are hints
version: "1.0.0"
target_protocol: "0.7"
context_modules:
  - id: timeline-fits
    type: behavior
    description: The deal timeline fits the card.
    path: context-modules/hubspot-ui/BEHAVIOR.md
    format: { id: dev.seedspec.behavior, version: "0.4" }
  - id: dialog-closes
    type: behavior
    description: The dialog closes on Escape.
    path: context-modules/frontend/dialog/BEHAVIOR.md
    format: { id: dev.seedspec.behavior }
---
# Behavior names are hints

A behavior sits in a descriptively named folder and a grouping folder; its
name need not equal either directory.
