# Context module types (Protocol 0.6)

What each type of context module usually holds and how an agent can use it.
These are expectations, not rules: authors write modules their own way, and
the declared type is a hint. Read the content and judge it.

A module may declare a standard format (`format: { id, version }` in the
manifest, or `format:` in its frontmatter). A declared standard format is
validated by `seedspec validate`; a module without one is plain Markdown.
`seedspec module verify <package>` shows each module's format status.

## intent

Standard format: `dev.seedspec.intent/0.2`.

**What to expect.** Markdown that extends `SPEC.md` with the owner's product or domain decisions: choices made, constraints, tone, who it is for. A root intent module may carry `overrides`, each naming a bundled package's module (`<bundled-package>/<module>`) and a reason; that module no longer applies.

**Ways to use it.**

- Read it with `SPEC.md` and let it settle questions the body leaves open.
- When a bundled package's rule disagrees with it, the owner wins.
- Treat an overridden module as not applying: do not follow it or install it.

## skill

Standard format: `dev.seedspec.skill/1`.

**What to expect.** An Agent Skill: frontmatter with `name` and a `description` that says when to use it, a Markdown body, and optional files beside it such as scripts, references, or assets.

**Ways to use it.**

- Follow it when the work matches its description.
- Install it for your harness with `seedspec skill install <package> <module>` so it loads like any other skill.
- Its scripts are package content: run them only with authorization.

## behavior

Standard format: `dev.seedspec.behavior/0.3`.

**What to expect.** Frontmatter with an intended `strength` (`must`, `should`, or `may`) and sometimes an `applies-when` condition. The body usually states the outcome as checkable statements, the recovery steps, known failures, and sometimes a section meant for an independent judge.

**Ways to use it.**

- Check your result against the outcome before you deliver, by looking at the result itself.
- Write tests from it: each outcome statement is a natural test case.
- Apply each clause only under its own condition.
- A harness may judge it after delivery; your own report is not that judgment.

## evaluation

Standard format: `dev.seedspec.evaluation/0.2`.

**What to expect.** Frontmatter listing checks, each usually a command with an id, the success criterion it covers, a description, and `argv`, meant to run on a read-only copy of the delivery. Files the checks use may sit beside it.

**Ways to use it.**

- Read them to learn how the work will be judged and what done looks like.
- Do not run them without the operator's authorization, and do not edit them or the files they read.
- Running them yourself is not evidence; `seedspec check --evaluate` with the operator's evaluator is.

## policy

Standard format: `dev.seedspec.policy/0.3`.

**What to expect.** Frontmatter listing rules, each with an id, a strength, and the rule text, and sometimes enforcement a harness can apply: protected paths, network limits, confined writes, or advisory command and content patterns.

**Ways to use it.**

- Follow the rules from the start of the session, whether or not anything enforces them.
- If a rule blocks the work, stop and say so instead of working around it.

## reference

Standard format: `dev.seedspec.reference/0.2`.

**What to expect.** Markdown with facts, examples, data, or source notes, often with data files beside it. Its description says what it holds and when to open it.

**Ways to use it.**

- Open it when the task needs what its description names.
- It informs the work; it is not a requirement, and `SPEC.md` wins when they disagree.

## implementation-profile

Standard format: `dev.seedspec.implementation-profile/0.2`.

**What to expect.** Unrestricted Markdown describing a stack, a structure, tools, or a procedure. A package may offer several; the adopter's selection lives in `.seedspec/project.yaml`, never in the package.

**Ways to use it.**

- Build with the selected profile. Treat unselected ones as options to offer, not instructions.
- Select one with `seedspec project <package> --profile <id>` when the owner chooses.
- A profile does not change what done means; `SPEC.md` and its success criteria do.

## design

Standard format: `dev.seedspec.design/0.1`.

**What to expect.** Token files, one per mode, in the W3C design tokens format, and a Markdown entrypoint with usage prose and a values table generated from the tokens. Tokens may say which part of the product each value applies to.

**Ways to use it.**

- Compile the values into the project's theme and use each value exactly; do not round or retype them.
- Look rules beyond the values (layout, hierarchy, density) belong to `SPEC.md` or behaviors.
