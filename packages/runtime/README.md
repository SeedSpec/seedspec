# `@seedspec/runtime`

Reference runtime for SeedSpec Protocol 0.7 (draft) package validation, inspection,
flattening, content digests, and check reports.

```bash
npm install @seedspec/runtime
```

```js
import {
  checkPackage,
  flattenPackage,
  inspectPackage,
  validatePackage,
  validateSpecSource
} from "@seedspec/runtime";

const record = await validatePackage("./package");
const inspection = await inspectPackage(record.root);
const flattenedSpec = await flattenPackage(record.root, { inline: true });
const inlineRecord = await validateSpecSource(flattenedSpec);
const check = await checkPackage(record.root);

console.log(inspection.id, inspection.version, inlineRecord.digest, check.status);
```

Validation resolves `SPEC.md` frontmatter over optional `seedspec.yaml`, expands
one-level sections, checks local references, validates bundled children, and
records provenance. Inspection also reports success anchors and unanchored
criteria. `checkPackage` reports which claims are enforceable and, when given
external evidence or an evaluator, whether a trusted runner satisfied them.

`scanPackageContents` lists binary files, executables, and archives by
content, and `inspectPackage` and `checkPackage` carry that list as
`contents`. These are warnings; they never change validity. `syncModules`
proposes, and with `write` appends, `context_modules` entries for undeclared
entrypoints under `context-modules/`.

`initPackage` writes a minimum `SPEC.md`. Project helpers read and write
adopter selections outside the package so they cannot change the digest.

None of these APIs execute package content or fetch format URLs. An evaluator
passed to `checkPackage` is caller-supplied and runs against a workspace.
