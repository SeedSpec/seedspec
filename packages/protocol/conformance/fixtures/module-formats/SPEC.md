---
id: study-cards
name: Duplex study cards
version: 0.3.0
target_protocol: "0.6"
description: A generator that turns a two-column list into duplex study cards for short-edge printing.
context_modules:
  - { id: decisions, type: intent, description: Owner decisions., path: context-modules/decisions/INTENT.md, format: { id: seedspec.intent, version: "0.2" } }
  - { id: workspace-rules, type: policy, description: Workspace rules., path: context-modules/workspace-rules/POLICY.md, format: { id: seedspec.policy, version: "0.3" } }
  - { id: print-cards, type: skill, description: Make and check the card PDF., path: context-modules/print-cards/SKILL.md, format: { id: io.agentskills.skill, version: "1" } }
  - { id: short-edge-study-card-backs, type: behavior, description: Backs land upright behind their fronts., path: context-modules/short-edge-study-card-backs/BEHAVIOR.md, format: { id: seedspec.behavior, version: "0.2" } }
  - { id: card-text-fits, type: behavior, description: Long text wraps inside its card., path: context-modules/card-text-fits/BEHAVIOR.md, format: { id: seedspec.behavior, version: "0.3" } }
  - { id: acceptance, type: evaluation, description: Page-count check., path: context-modules/acceptance/EVAL.md, format: { id: seedspec.evaluation, version: "0.2" }, applies_to: { stages: [verification] } }
  - { id: printer-notes, type: reference, description: Printer model and paper sizes., path: context-modules/printer-notes/NOTES.md, format: { id: seedspec.reference, version: "0.2" } }
  - { id: pdf-profile, type: implementation-profile, description: Node and pdf-lib., path: context-modules/pdf-profile/PROFILE.md, format: { id: seedspec.implementation-profile, version: "0.2" } }
  - { id: brand, type: design, description: Card colours and type., path: context-modules/brand/DESIGN.md, format: { id: org.w3c.design-tokens, version: "2025.10" } }
---
# Duplex study cards

Turn studio.csv (prompt, answer) into studio.pdf: fronts on odd pages, answers on the backs, for a printer that flips on the short edge.
