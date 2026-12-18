---
id: invalid-prerequisite-capability
name: Invalid prerequisite capability
version: "1.0.0"
target_protocol: "0.6"
prerequisites:
  items:
    - id: git-repo
      domain: git
      access: read
      description: Read commit history.
      capabilities: [missing-capability]
---
# Invalid prerequisite capability

References a capability that is not declared.
