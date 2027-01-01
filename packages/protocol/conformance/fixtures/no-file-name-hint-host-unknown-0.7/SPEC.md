---
id: example.no-hint-host-unknown
name: No file-name hint for host or unknown types
version: "1.0.0"
target_protocol: "0.7"
context_modules:
  - { id: card, type: acme.card, description: A host-defined card module., path: context-modules/card/BEHAVIOR.md }
  - { id: widget, type: widget, description: A module of a type no one defines yet., path: context-modules/widget/POLICY.md }
---
# No file-name hint for host or unknown types

A host-defined or unknown type has no canonical name to compare a file name with.
