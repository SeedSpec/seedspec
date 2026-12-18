---
name: brand
description: The owner's card colours, type and spacing.
format: dev.seedspec.design/0.1
modes: [light]
source: tokens/
---
# Brand design values

Quiet study cards: dark ink on white, one clay accent for card numbers. The token
files in `tokens/` are the source of truth; this page is a readable copy. Each row
says where the value shows, by the card part names in SPEC.md.

<!-- generated:start (do not edit: regenerate from tokens/*.tokens.json) -->
| Token | Type | Value | Alias of | Applies to |
|---|---|---|---|---|
| `color.ink` | color | #1a1c1e |  | `card-text` color |
| `color.paper` | color | #ffffff |  | `card` background-color<br>`card-number` color |
| `color.accent` | color | #b8422e |  | `card-number` background-color |
| `color.rule` | color | #b8422e | `color.accent` | `cut-guide` border-top-color |
| `font.body` | fontFamily | Public Sans, sans-serif |  | `card-text` font-family |
| `font.size-min` | dimension | 11px |  |  |
| `space.card-padding` | dimension | 6px |  | `card` padding<br>distance: `card.top` to `card-text.top` |
<!-- generated:end -->

Public Sans everywhere; never below the minimum size above.
