---
format: dev.seedspec.intent/0.2
name: decisions
description: Owner decisions for the study cards.
decisions:
  - id: short-edge
    decision: Cards print double-sided, flipping on the short edge; the driver turns the back page.
    source: owner
  - id: no-bleed
    decision: Cards are cut by hand on a home printer, so no bleed is needed.
    source: owner
    overrides: [print-kit/bleed-margins]
  - id: six-per-sheet
    decision: Six cards per A4 sheet, two across and three down.
    source: author
    rationale: Implied by the owner's worked example; not yet confirmed.
---
# Decisions

The owner prints at home on A4. See the decision list above; SPEC.md stays the source of product intent.
