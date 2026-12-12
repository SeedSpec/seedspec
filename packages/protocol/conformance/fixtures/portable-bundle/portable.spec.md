---
id: portable-bundle
name: Portable bundle
version: "1.0.0"
target_protocol: "0.5"
metadata:
  license: MIT
  derived_from:
    id: example.changelog-notes
    version: "3.0.0"
    digest: sha256:7b485074e26baefca4a773eec285014384c221b1326f7927279f9c7f34d9c64b
context_modules:
  - id: release-runbook
    type: reference
    description: Operational checklist embedded inline.
    inline: |
      # Release runbook

      Confirm the release window before publishing notes.
bundled_packages:
  - id: inline-child
    version: "1.0.0"
    digest: sha256:67f86ee95b13cb2151146515527dccd99a11d2a0ffd6bdece0c40c45dc1b1f31
    optional: true
    inline: |
      ---
      id: inline-child
      name: Inline child
      version: "1.0.0"
      capabilities:
        items:
          - id: render-badge
            name: Render badge
            description: Renders a release status badge.
      ---
      # Inline child

      Renders a status badge.
---
# Portable bundle

A single-file specification with remix provenance, an inline context module,
and an inline optional bundled child.
