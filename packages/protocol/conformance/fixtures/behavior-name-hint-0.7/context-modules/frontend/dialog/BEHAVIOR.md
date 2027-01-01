---
name: escape-closes-dialog
description: Use when building the card's dialog.
format: dev.seedspec.behavior/0.4
---
# Escape closes the dialog

## Outcome

- Pressing Escape closes the dialog and returns focus to its opener.

## Recovery

Restore the key handler; do not remove the close button.
