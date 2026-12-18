---
id: invalid-override-target
name: Study cards
version: "1.0.0"
target_protocol: "0.6"
context_modules:
  - id: decisions
    type: intent
    description: Owner decisions, including the vendor rule they override.
    path: context-modules/decisions/INTENT.md
    format: { id: dev.seedspec.intent, version: "0.2" }
  - id: answers-upright
    type: behavior
    description: Each answer prints upright behind its own question.
    path: context-modules/answers-upright/BEHAVIOR.md
    format: { id: dev.seedspec.behavior, version: "0.3" }
bundled_packages:
  - id: print-kit
    version: "1.2.0"
    digest: sha256:23cb148d7fe3d900ebc9c1507e721b4a60977965f82f1e962745d5597107201f
    path: bundled-packages/print-kit/SPEC.md
---
# Study cards

Turn a two-column list into a duplex PDF of study cards, six per A4 sheet,
printed on the owner's home printer and cut by hand.
