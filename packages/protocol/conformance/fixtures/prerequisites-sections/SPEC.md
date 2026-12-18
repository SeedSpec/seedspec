---
id: prerequisites-sections
name: Prerequisites sections
version: "1.0.0"
target_protocol: "0.6"
capabilities:
  items:
    - id: release-notes
      name: Release notes
      description: Compiles release notes for a release window.
prerequisites:
  sections:
    - id: core
      name: Core systems
      items:
        - id: git-repo
          domain: git
          access: read
          required: true
          description: Read commit and pull request history for the release window.
          capabilities: [release-notes]
    - id: external
      name: Optional systems
      path: prerequisites/external.yaml
---
# Release notes

Compile release notes from repository history and optional issue metadata.
