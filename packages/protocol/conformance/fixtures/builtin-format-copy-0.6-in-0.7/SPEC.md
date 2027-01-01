---
id: builtin-format-copy-0-6-in-0-7
name: 0.6.3 format schemas in a 0.7 package
version: "1.0.0"
target_protocol: "0.7"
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
