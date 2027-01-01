---
id: example.file-name-hints
name: File name hints
version: "1.0.0"
target_protocol: "0.7"
context_modules:
  - { id: rules, type: policy, description: Plural name for a set of rules., path: context-modules/rules/POLICIES.md }
  - { id: checks, type: evaluation, description: EVAL.md stays accepted., path: context-modules/checks/EVAL.md }
  - { id: notes, type: reference, description: Plural reference name., path: context-modules/notes/REFERENCES.md }
  - { id: look, type: design, description: A design module that is not DESIGN.md., path: context-modules/look/STYLE.md }
  - { id: hosting, type: implementation-profile, description: A profile that is not PROFILE.md., path: context-modules/hosting/HOSTING.md }
  - { id: dialog, type: skill, description: A skill in a grouping folder., path: context-modules/frontend/dialog/SKILL.md }
---
# File name hints

Plural and non-canonical names validate without warnings.
