---
id: invalid-preview-config
name: Invalid preview config
version: "1.0.0"
target_protocol: "0.5"
configuration:
  variables:
    - id: release-window
      type: object
      description: Release window metadata.
      schema:
        type: object
        required: [label]
        properties:
          label:
            type: string
        additionalProperties: false
preview:
  configuration:
    release-window:
      unexpected: true
---
# Invalid preview config

Preview configuration violates the declared object schema.
