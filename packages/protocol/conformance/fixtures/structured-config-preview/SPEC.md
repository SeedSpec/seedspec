---
id: structured-config-preview
name: Structured config preview
version: "1.0.0"
target_protocol: "0.6"
configuration:
  variables:
    - id: release-window
      name: Release window
      type: object
      description: Release window metadata populated by the adopting agent.
      required: true
      schema:
        type: object
        required: [label, start_date]
        properties:
          label:
            type: string
            minLength: 1
          start_date:
            type: string
            format: date
        additionalProperties: false
      example:
        label: "v2.4.0"
        start_date: "2026-08-01"
    - id: entries
      name: Changelog entries
      type: array
      description: Structured changelog rows populated during adoption.
      items:
        type: object
        schema:
          type: object
          required: [title, category]
          properties:
            title:
              type: string
            category:
              enum: [feature, fix, breaking]
          additionalProperties: false
      default: []
preview:
  description: Synthetic release summary for host preview rendering.
  configuration:
    release-window:
      label: "v2.4.0"
      start_date: "2026-08-01"
    entries:
      - title: Add dark theme toggle
        category: feature
  data:
    kpi_strip:
      merged_prs: 18
      contributors: 5
---
# Structured config preview

Renders a release summary from structured configuration inputs.
