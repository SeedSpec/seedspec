---
name: bleed-margins
description: Every printed page keeps a 3 mm bleed on each edge, so artwork that touches the trim line survives a guillotine cut. Judged on the delivered PDF.
format: dev.seedspec.behavior/0.3
strength: must
applies-when: The delivery is a PDF meant for printing and cutting.
---
# Bleed margins

## Outcome

- Each page is 3 mm larger than the trim size on every edge.
- Artwork that touches the trim line extends into the bleed.

## Recovery

Name the page that has no bleed. Change only its page size and the artwork that touches the trim, then render it again and look at it.

## Known failures

Adding the bleed to the trim size twice; scaling the artwork instead of extending it.

## Judge

```text
## Not a section: judges define their own format here.
```
