---
id: invalid-config-schema
name: Invalid config schema
version: "1.0.0"
target_protocol: "0.5"
configuration:
  variables:
    - id: bad-pattern
      type: string
      description: Unsafe regex pattern in schema.
      schema:
        type: string
        pattern: "(a+)+"
---
# Invalid config schema

Declares a configuration schema with an unsafe regex pattern.
