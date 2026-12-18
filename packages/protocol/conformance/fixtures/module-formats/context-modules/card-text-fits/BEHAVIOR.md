---
name: card-text-fits
description: When a card's text is longer than one line, it wraps inside its card at 11 pt or larger. Judged on the delivered PDF.
format: dev.seedspec.behavior/0.3
strength: should
applies-when: A prompt or answer in the person's list has more than 40 characters.
applicability: [long-text]
gate: [content]
---
# Card text fits

## Outcome

- Every long prompt wraps onto several lines inside its own card.
- No text is smaller than 11 pt.

## Recovery

Name the card whose text does not fit. Change only that card's wrapping or size, then render the page again and look at it.

## Judge

```judge
format: dev.seedspec.judge/0.3
behavior: card-text-fits
threshold: 0.5
inputs:
  pdf: { kind: delivered-pdf }
  list: { kind: owner-file, path: studio.csv }
evidence:
  page1: { kind: pdf-page, of: pdf, page: 1, dpi: 100, gray: true }
requests:
  - id: page1
    image: page1
    questions:
      - id: wraps
        ask: "In the attached image, does every block of text stay inside its own card outline?"
        "true": "All text stays inside its card."
        "false": "Some text crosses a card edge."
facts:
  - id: long-text
    item: the list
    decision: "Some prompt or answer in the list has more than 40 characters."
    aspect: content
    by: code
    gate: false
    check: { max_cell_length: { of: list, greater_than: 40 } }
    feedback: "The list has no prompt or answer longer than 40 characters."
  - id: page1.wraps
    item: page 1
    decision: "All text on page 1 stays inside its card."
    aspect: content
    by: model
    check: { answer: { question: page1.wraps, is: true } }
    feedback: "Page 1: what is wrong is that some text crosses its card edge."
```
