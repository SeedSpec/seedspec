# Composition

> Informative. Normative bundled-child rules are in `protocol.md`.

0.6 composition is exact bundled packages, not a capability solver.

A parent records a child `id`, `version`, `digest`, and `path` (or `inline`
single-file `SPEC.md`). Optional children add `optional: true`. Enabling an
optional child is project state. It does not change the parent digest.

How the child participates is prose. There is no `provides` / `requires`
graph. Kind does not decide root versus addition.

## What the package cannot know

Whether the host already has equivalent behavior, whether names match, or
whether two packages conflict in real code. Those are review for the
agent inspecting the actual system.

Structural errors stay hard: unsafe paths, duplicate IDs, digest
mismatch, missing files.

## Owner over vendor

A bundled package can carry a vendor's guidance. The root package wins
when the two disagree, and a deeper package ranks below its parent. See
Precedence in `protocol.md`.

Read it as owner facts over vendor rules. A vendor rule such as "a rate with
no records shows a dash" must not replace a percentage the owner asked for,
even if the owner never mentions the rule. Check what the owner asked for
first, then apply vendor rules clause by clause where their conditions hold.

To set a vendor module aside entirely, list it with a one-line reason in the
`overrides` of an owner intent module that declares `dev.seedspec.intent`.
That is the only way to override one, and `overrides` in any other module
fails validation.

Semantic composition questions stay review. Do not fail resolution
because a vocabulary word is missing from another package's YAML.

## Feature into a host

The child names required host concepts. The host keeps its names. The
agent maps them. Rejecting the child because the host package did not
declare a matching capability is the failure mode 0.6 is meant to avoid.
