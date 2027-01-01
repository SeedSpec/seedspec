---
id: example.mixed-families
name: Mixed families
version: "1.0.0"
target_protocol: "0.7"
bundled_packages:
  - id: protocol-0-5-package
    version: "1.0.0"
    digest: sha256:0b3645d6a47bf9be99071f2832ca65d328bd28936034db64c1839cf8585ca420
    path: bundled-packages/printer-notes/SPEC.md
  - id: patch-builtin-format-copy
    version: "1.0.0"
    digest: sha256:c2f3832373b4c86436da4f949d52049cb98966e65aa7b5d9bdafae63b20959f8
    path: bundled-packages/labels/SPEC.md
---
# Mixed families

A 0.7 package bundles an unchanged 0.5 child and an unchanged 0.6 child. Each
validates under its own family's rules.
