---
id: invalid-format-type
name: Invalid format type
version: "1.0.0"
target_protocol: "0.6"
context_modules:
  - id: printer-notes
    type: reference
    description: Printer model and duplex settings.
    path: context-modules/NOTES.md
    format: { id: dev.seedspec.policy, version: "0.3" }
---
# Labels

Print one address label per row of the list.
