---
id: protocol-0-5-package
name: Protocol 0.5 package
version: "1.0.0"
target_protocol: "0.5"
context_modules:
  - id: printer-notes
    type: reference
    description: The owner's printer and its duplex setting.
    inline: |
      # Printer notes

      Duplex on, flip on the short edge.
---
# Labels

Print one address label per row of the list.
