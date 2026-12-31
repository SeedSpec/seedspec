---
id: overrides-other-type
name: Overrides in another type
version: "1.0.0"
target_protocol: "0.6"
context_modules:
  - id: printer-notes
    type: reference
    description: The owner's printer, with an overrides list a reference cannot carry.
    inline: |
      ---
      name: printer-notes
      description: The owner's printer and its duplex setting.
      overrides:
        - module: print-kit/bleed-margins
          reason: Cards are cut by hand from plain A4, so pages have no bleed.
      ---
      # Printer notes

      Duplex on, flip on the short edge.
---
# Labels

Print one address label per row of the list.
