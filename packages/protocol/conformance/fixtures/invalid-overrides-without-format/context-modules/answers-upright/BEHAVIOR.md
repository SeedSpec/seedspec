---
name: answers-upright
description: When the cards print double-sided with a short-edge flip, each answer reads upright behind its own question. Judged on the delivered PDF.
format: dev.seedspec.behavior/0.3
strength: should
applies-when: The delivery is a duplex card PDF.
---
# Answers upright

## Outcome

- Each answer sits behind its own question after a short-edge flip.
- All answer text reads upright as displayed.

## Recovery

Name the back page that is wrong and whether the position or the rotation is wrong. Change only that, then render the page again and look at it.
