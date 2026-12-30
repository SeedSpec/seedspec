---
id: print-kit
name: Print kit
version: "1.2.0"
target_protocol: "0.6"
context_modules:
  - id: bleed-margins
    type: behavior
    description: Printed pages keep a 3 mm bleed on every edge.
    path: context-modules/bleed-margins/BEHAVIOR.md
    format: { id: dev.seedspec.behavior, version: "0.3" }
  - id: print-pdf
    type: skill
    description: Write print-ready PDFs with pdf-lib.
    path: context-modules/print-pdf/SKILL.md
    format: { id: dev.seedspec.skill, version: "1" }
  - id: paper-sizes
    type: reference
    description: Paper sizes and printable areas. Open when choosing a page size.
    path: context-modules/paper-sizes/SIZES.md
    format: { id: dev.seedspec.reference, version: "0.2" }
---
# Print kit

Vendor guidance for print-ready PDF output.
