---
format: seedspec.design/0.1
name: brand
description: The owner's card colours, type and spacing.
standard: { id: org.designtokens.format, version: "2025.10" }
tokens: [tokens/brand.tokens.json]
usage:
  card-number:
    backgroundColor: "{color.accent}"
    textColor: "{color.paper}"
---
# Brand

## Overview

Quiet study cards: dark ink on white, one clay accent for card numbers.

## Colors

<!-- seedspec:design-values:begin -->
| Token | Type | Value | Use |
|---|---|---|---|
| `color.ink` | color | #1a1c1e | Card text |
| `color.paper` | color | #ffffff | Card background |
| `color.accent` | color | #b8422e | Card number badge |
| `color.rule` | color | #b8422e | Cut guide lines |
| `font.body` | fontFamily | Public Sans, sans-serif | All card text |
| `font.size-min` | dimension | 11px | Smallest text size (pt rendered at 1px = 1pt) |
| `space.card-padding` | dimension | 6px | Inner card padding |
<!-- seedspec:design-values:end -->

## Typography

Public Sans everywhere; never below the minimum size above.
