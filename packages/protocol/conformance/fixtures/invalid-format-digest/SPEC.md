---
id: invalid-format-digest
name: Format schemas
version: "1.0.0"
target_protocol: "0.6"
context_modules:
  - id: labels-fit
    type: behavior
    description: Label text stays inside each label.
    path: context-modules/labels-fit/BEHAVIOR.md
    format:
      id: dev.seedspec.behavior
      version: "0.3"
  - id: label-checklist
    type: reference
    description: What to check before printing labels.
    path: context-modules/checklist/CHECKLIST.md
    format:
      id: com.example.checklist
      version: "1"
      path: formats/checklist.schema.json
      digest: "sha256:0000000000000000000000000000000000000000000000000000000000000000"
---
# Labels

Print one address label per row of the list.
