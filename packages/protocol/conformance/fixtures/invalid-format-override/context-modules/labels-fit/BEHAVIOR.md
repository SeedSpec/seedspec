---
name: labels-fit
description: Every address stays inside its label on the delivered PDF.
format: dev.seedspec.behavior/0.3
strength: whenever-convenient
---
# Labels fit

## Outcome

- Every address stays inside its own label outline.

## Recovery

Name the label whose address does not fit. Change only that label's size or wrapping, then render the page again.
