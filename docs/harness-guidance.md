# Harness guidance (experimental)

> Informative and untested. Nothing here is part of the protocol, and no
> conformance case checks it. It records how a harness that judges behaviors
> might use what a behavior declares. Change it as evidence arrives.

## What the protocol fixes

- A behavior states `strength` (`must`, `should`, or `may`; default `must`) and
  may state `applies-when`. Both are the author's intent.
- The owner's facts win over vendor rules, decided per clause. Overriding a
  vendor `must` needs an owner decision recorded in the root package.
  Unresolved conflicts go to the owner. See Precedence in `protocol.md`.
- `## Judge` is opaque in `dev.seedspec.behavior/0.3` and `0.4`. A judge package defines its own format.

## One way to handle strength

- `must`: gate the delivery on it. Send the failed facts and the behavior's
  Recovery back to the builder for a small, fixed number of rounds.
- `should`: send it back once and accept either a fix or a stated reason.
- `may`: offer it to the builder; do not judge it.
- A behavior that does not apply is not judged. When the harness cannot tell
  whether it applies, report a `must` as undetermined rather than passed.

## Judging

- Judge with a model independent of the builder. A builder can misreport its
  own work, and the same model judging itself can repeat its own mistake.
- Use only evidence the harness collects itself, such as rendered pages, never
  the builder's account of them.
- Let code decide exact facts, and ask the model one-fact questions.
- Feedback names what is wrong, not the expected value.
- Check a behavior against known good and bad deliveries, or have someone
  other than its author review it, before it gates work.
