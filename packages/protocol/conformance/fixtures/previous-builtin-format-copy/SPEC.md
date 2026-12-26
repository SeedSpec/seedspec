---
id: previous-builtin-format-copy
name: Previous format schemas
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
      path: formats/behavior.schema.json
  - id: workspace-rules
    type: policy
    description: Workspace rules.
    path: context-modules/workspace-rules/POLICY.md
    format:
      id: dev.seedspec.policy
      version: "0.3"
      path: formats/policy.schema.json
---
# Labels

Print one address label per row of the list.
