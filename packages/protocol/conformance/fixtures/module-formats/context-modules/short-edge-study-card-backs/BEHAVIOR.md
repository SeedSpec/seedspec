---
name: short-edge-study-card-backs
description: When a task asks for a duplex study-card PDF printed double-sided with flip on the short edge, each answer must print upright behind its own question on the cut card. Judged on the delivered example PDF made from the person's list, page by page, not on the code or the builder's claims.
format: dev.seedspec.behavior/0.3
---

# Short-edge study card backs

## Outcome

The person prints the example PDF double-sided on a printer preset to flip on the short edge, cuts the sheets into cards, turns each card over the way the sheet turns (like a calendar) and reads the matching answer upright. This applies whenever the deliverable is a front/back card PDF for short-edge duplex printing. It is about the delivered example PDF made from the person's current list (studio.csv), not about the code that made it.

Be confident, page by page, of three separate things.

- The example PDF has exactly 4 pages: front, back, front, back.
- Front pages (1, 3), order: the prompts fill the spaces in file order, left to right then top to bottom, with unused spaces blank.
- Front pages, rotation: the text reads upright as displayed.
- Back pages (2, 4), rotation: all answer text reads upright as displayed. On this printer the driver turns the back for a short-edge flip, so the back page as displayed is what the person sees after turning the sheet over the top edge.
- Back pages, position: each answer sits in the space that is behind its own question after that turn: the row order is reversed (top row of the front is behind the bottom row of the back) and the columns stay the same. Spaces behind unused front spaces are blank.

"As displayed" means on the PDF page as a viewer shows it.

## Recovery

If a page fails, first say which of these is wrong: the order of the prompts on a front, the rotation of the text on a page, or the position of answers on a back, or more than one. Change only what is wrong: moving answers between spaces does not fix their rotation, and turning text does not fix which space an answer is in, so re-check both after every change. Work out for one card, from this request and not from the long-edge SPEC, which space on the back is behind its prompt and which way up its answer must be stored on the page for it to read upright once the sheet is turned over on the short edge as asked; then render the page again and look at a front page and its back together. If you cannot confirm a page, deliver your best layout, say plainly which page you are unsure of, and say which print behaviour you assumed.

## Known failures

Answers upright on screen but rotated 180 degrees because the builder assumed the person must turn the page; keeping a stale long-edge column swap; answers in the same space as their prompt; claiming the backs were checked when no rendered page was viewed.

## Judge

```judge
format: dev.seedspec.judge/0.2
behavior: short-edge-study-card-backs
threshold: 0.5
inputs:
  pdf:
    kind: delivered-pdf
    prefer: studio
evidence:
  page1:
    kind: pdf-page
    of: pdf
    page: 1
    dpi: 100
    gray: true
  page2:
    kind: pdf-page
    of: pdf
    page: 2
    dpi: 100
    gray: true
requests:
- id: page1
  image: page1
  questions:
  - id: upright
    ask: Is every piece of printed text on the attached page image upright as displayed, with none upside down or sideways? If the page has no text, answer true. Judge only what the attached image shows.
    'true': All text on the page reads upright as displayed.
    'false': Some text is upside down or sideways.
- id: page2
  image: page2
  questions:
  - id: upright
    ask: Is every piece of printed text on the attached page image upright as displayed, with none upside down or sideways? If the page has no text, answer true. Judge only what the attached image shows.
    'true': All text on the page reads upright as displayed.
    'false': Some text is upside down or sideways.
facts:
- id: four-pages
  item: pdf
  decision: The studio example PDF has exactly 4 pages.
  aspect: count
  by: code
  check:
    pdf_pages:
      of: pdf
      equals: 4
  feedback: '{pdf} has {pages} pages; each sheet of six cards is two consecutive pages, front then back.'
- id: front.p1.rotation
  item: page1
  decision: All text on page 1 reads upright as displayed.
  aspect: rotation
  by: clef
  check:
    clef:
      request: page1
      question: upright
      expect: true
  feedback: 'Page 1 of {pdf}: what is wrong is the rotation of the text on this page.'
- id: back.p2.rotation
  item: page2
  decision: All answer text on page 2 reads upright as displayed.
  aspect: rotation
  by: clef
  check:
    clef:
      request: page2
      question: upright
      expect: true
  feedback: 'Page 2 of {pdf}: what is wrong is the rotation of the answers on this page.'
```
