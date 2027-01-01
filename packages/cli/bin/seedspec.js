#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  applyProjectUpdates,
  checkPackage,
  conformanceSuiteVersion,
  createLock,
  flattenPackage,
  formatCheck,
  formatConformanceResult,
  formatContents,
  formatError,
  formatInspection,
  formatInstall,
  formatInstallVerification,
  formatLock,
  formatLockVerification,
  formatModuleFormats,
  formatModuleSync,
  formatProject,
  formatRepin,
  getPackage,
  initPackage,
  inspectPackage,
  installPackage,
  loadOrCreateProject,
  protocolPackageVersion,
  protocolRelease,
  protocolReleaseDigest,
  protocolVersion,
  repinPackage,
  runtimeVersion,
  runBundledConformanceSuite,
  runConformanceSuite,
  saveProject,
  scanPackageContents,
  SeedSpecError,
  startPreviewServer,
  syncInstall,
  syncModules,
  updateDesignTable,
  validatePackage,
  validateProject,
  verifyInstall,
  verifyLock,
  writeLock
} from "@seedspec/runtime";

const CLI_VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
).version;

const HELP = `SeedSpec CLI ${CLI_VERSION} (Protocol ${protocolVersion}, experimental)

Usage:
  seedspec init [directory] [--id <id>] [--name <name>] [--force] [--json]
  seedspec validate <package-path | SPEC.md | -> [--verbose]
  seedspec digest <package-path | SPEC.md | ->
  seedspec design-table <DESIGN.md> [--write]
  seedspec inspect <package-path | SPEC.md | -> [--json] [--verbose]
  seedspec flatten <package-path | SPEC.md | -> [--inline] [--output <SPEC.md>]
  seedspec check <package-path | SPEC.md | -> [--json] [--strict] [--verbose]
      [--evidence <file>] [--evaluate <script> --workspace <dir>]
      [--output <file.json>]
  seedspec lock <package-path> [--output <seedspec.lock.json>] [--json]
  seedspec verify-lock <lock-file> [--json]
  seedspec repin <package-path | SPEC.md> [--check] [--json]
  seedspec modules sync <package-path> [--write] [--allow-todo] [--json]
  seedspec get <package-path> --digest sha256:... --output <dir>
  seedspec preview <package-path> [--port <number>]
      [--evaluate <script> --workspace <dir>]
  seedspec project <package-path> [--file <project.yaml>] [--json]
      [--profile <id>] [--set <id=value>] [--enable <id>]
  seedspec skill [--output <path>]
  seedspec install <package-path | SPEC.md> [--harness <id>]... [--dir <project>]
      [--force] [--dry-run] [--json]
  seedspec install verify [--dir <project>] [--json]
  seedspec install sync [--dir <project>] [--dry-run] [--json]
  seedspec conformance [cases.yaml] [--json] [--output <report.json>]
  seedspec version [--json]

validate, digest, and inspect accept a package directory, a single Markdown
spec file, or - for stdin, and never execute package content. flatten writes
only the explicit output path; --inline embeds eligible context modules and
bundled packages into one self-contained SPEC.md. check may run a
caller-supplied evaluator against a workspace; it does not execute files from
the package. check --output writes JSON: a shaped evidence record when
verification ran, or the full check report otherwise. Project state lives
outside the package so it cannot change the package digest.

install validates a package and writes its context modules as Agent Skills
where existing harnesses look (--harness claude-code: .claude/skills; codex or
agents: .agents/skills; default agents). Skill modules are copied as-is;
behavior, reference, and design modules become generated skills, and the
owner's intent becomes a <package>-decisions skill. Bundled packages' modules
are installed with the package id as a prefix unless the owner overrides
them. It records
package and skill digests in .seedspec/install-lock.json; install verify reports drift
and install sync reinstalls from the recorded sources. It never runs package
content.

repin recomputes every bundled_packages digest pin from the deepest child up
and edits only the digest scalars, in place. It never changes id or version,
writes all pins or none, and refuses a declaration whose id or version does
not match its child. --check writes nothing and exits nonzero on drift.

modules sync proposes context_modules entries for module entrypoints under
context-modules/ (SKILL.md, BEHAVIOR.md, PROFILE.md, ...) that the manifest
does not declare: id from the directory, type from the file name (a hint),
description from the entrypoint's frontmatter. It prints a diff and writes
nothing unless --write, which appends the entries in place. It never changes
or removes an existing entry; it reports stale paths and type mismatches.

validate, inspect, and check report binary files, executables, and archives
found by content as warnings; they never change validity. --verbose lists
each file with its size, kind, and where it sits in the package.
`;

const BOOLEAN_OPTIONS = new Set(["help", "json", "strict", "force", "inline", "write", "dry-run", "check", "verbose", "allow-todo"]);
const VALUE_OPTIONS = new Set([
  "output",
  "evidence",
  "evaluate",
  "workspace",
  "digest",
  "port",
  "id",
  "name",
  "file",
  "profile",
  "dir"
]);
const REPEATABLE_OPTIONS = new Set(["set", "enable", "harness"]);

function parseArguments(args) {
  const positional = [];
  const options = new Map();
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    if (!value.startsWith("--")) {
      positional.push(value);
      continue;
    }
    const name = value.slice(2);
    if (BOOLEAN_OPTIONS.has(name)) {
      options.set(name, true);
      continue;
    }
    if (REPEATABLE_OPTIONS.has(name) || VALUE_OPTIONS.has(name)) {
      const optionValue = args[index + 1];
      if (!optionValue || optionValue.startsWith("--")) {
        throw new SeedSpecError(`Option ${value} requires a value`, {
          code: "MISSING_OPTION_VALUE"
        });
      }
      if (REPEATABLE_OPTIONS.has(name)) {
        const collected = options.get(name) ?? [];
        collected.push(optionValue);
        options.set(name, collected);
      } else {
        if (options.has(name)) throw new SeedSpecError(`Option ${value} may be supplied only once`, {
          code: "DUPLICATE_OPTION"
        });
        options.set(name, optionValue);
      }
      index += 1;
      continue;
    }
    throw new SeedSpecError(`Unknown option: ${value}`, {
      code: "UNKNOWN_OPTION"
    });
  }
  return { positional, options };
}

function assertOptions(options, allowed) {
  const permitted = new Set(allowed);
  const unknown = [...options.keys()].find((name) => !permitted.has(name));
  if (unknown) throw new SeedSpecError(`Unknown option: --${unknown}`, {
    code: "UNKNOWN_OPTION"
  });
}

function requirePositionals(positional, minimum, maximum, usage) {
  if (positional.length < minimum || positional.length > maximum) {
    throw new SeedSpecError(`Usage: ${usage}`, { code: "INVALID_ARGUMENTS" });
  }
}

function writeJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function readStdinBytes() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
  }
  return Buffer.concat(chunks);
}

async function resolveInput(target) {
  if (target === "-") {
    return { source: await readStdinBytes(), label: "<stdin>" };
  }
  return target;
}

function assertNotStdin(target, command) {
  if (target === "-") {
    throw new SeedSpecError(`seedspec ${command} requires a filesystem path, not stdin (-)`, {
      code: "INVALID_ARGUMENTS"
    });
  }
}

async function run() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "help" || command === "--help") {
    process.stdout.write(HELP);
    return;
  }
  if (command === "--version") {
    process.stdout.write(`${CLI_VERSION}\n`);
    return;
  }

  const { positional, options } = parseArguments(args);
  if (options.has("help")) {
    process.stdout.write(HELP);
    return;
  }

  switch (command) {
    case "init": {
      assertOptions(options, ["id", "name", "force", "json"]);
      requirePositionals(positional, 0, 1, "seedspec init [directory] [--id <id>] [--name <name>] [--force] [--json]");
      const created = await initPackage(positional[0] ?? ".", {
        id: options.get("id"),
        name: options.get("name"),
        force: options.has("force")
      });
      let unlisted = [];
      try {
        unlisted = (await syncModules(created.root)).added.map(({ path: modulePath }) => modulePath);
      } catch {
        unlisted = [];
      }
      process.stdout.write(options.has("json")
        ? writeJson({ ...created, unlisted_modules: unlisted })
        : `Initialized ${created.id}\nSPEC.md: ${created.specPath}\n`
          + (unlisted.length > 0
            ? `Found ${unlisted.length} module entrypoint(s) under context-modules/; run seedspec modules sync ${positional[0] ?? "."} to add them\n`
            : ""));
      return;
    }
    case "validate": {
      assertOptions(options, ["verbose"]);
      requirePositionals(positional, 1, 1, "seedspec validate <package-path | SPEC.md | -> [--verbose]");
      const record = await validatePackage(await resolveInput(positional[0]));
      const contents = await scanPackageContents(record);
      process.stdout.write(
        `Valid SeedSpec package: ${record.manifest.id}@${record.manifest.version}\n`
        + `Name: ${record.manifest.name}\n`
        + (record.manifest.kind ? `Kind: ${record.manifest.kind}\n` : "")
        + `Protocol: ${record.manifest.target_protocol ?? protocolVersion}\n`
        + `Digest: ${record.digest}\n`
        + formatModuleFormats(record.moduleFormats).map((line) => `${line}\n`).join("")
        + formatContents(contents, { verbose: options.has("verbose") }).map((line) => `${line}\n`).join("")
      );
      return;
    }
    case "design-table": {
      assertOptions(options, ["write"]);
      requirePositionals(positional, 1, 1, "seedspec design-table <DESIGN.md> [--write]");
      const result = await updateDesignTable(positional[0], { write: options.has("write") });
      process.stdout.write(options.has("write")
        ? `${result.changed ? "Updated" : "Unchanged"}: ${positional[0]}\n`
        : `${result.table}\n`);
      return;
    }
    case "digest": {
      assertOptions(options, []);
      requirePositionals(positional, 1, 1, "seedspec digest <package-path | SPEC.md | ->");
      process.stdout.write(`${(await validatePackage(await resolveInput(positional[0]))).digest}\n`);
      return;
    }
    case "inspect": {
      assertOptions(options, ["json", "verbose"]);
      requirePositionals(positional, 1, 1, "seedspec inspect <package-path | SPEC.md | -> [--json] [--verbose]");
      const inspection = await inspectPackage(await resolveInput(positional[0]));
      process.stdout.write(options.has("json")
        ? writeJson(inspection)
        : `${formatInspection(inspection, { verbose: options.has("verbose") })}\n`);
      return;
    }
    case "flatten": {
      assertOptions(options, ["output", "inline"]);
      requirePositionals(
        positional,
        1,
        1,
        "seedspec flatten <package-path | SPEC.md | -> [--inline] [--output <SPEC.md>]"
      );
      const flattened = await flattenPackage(await resolveInput(positional[0]), {
        inline: options.has("inline")
      });
      const output = options.get("output");
      if (!output) {
        process.stdout.write(flattened);
        return;
      }
      const destination = path.resolve(output);
      await writeFile(destination, flattened, "utf8");
      process.stdout.write(`Flattened SPEC.md: ${destination}\n`);
      return;
    }
    case "check": {
      assertOptions(options, ["json", "strict", "verbose", "evidence", "evaluate", "workspace", "output"]);
      requirePositionals(
        positional,
        1,
        1,
        "seedspec check <package-path | SPEC.md | -> [--json] [--strict] [--verbose] [--evidence <file>] [--evaluate <script> --workspace <dir>]"
      );
      const report = await checkPackage(await resolveInput(positional[0]), {
        strict: options.has("strict"),
        evidence: options.get("evidence"),
        evaluate: options.get("evaluate"),
        workspace: options.get("workspace")
      });
      const output = options.get("output");
      if (output) {
        const evidence = report.verification
          ? {
              evidence_version: protocolVersion,
              package_id: report.package.id,
              package_digest: report.package.digest,
              runner: report.verification.runner,
              checks: report.evaluation?.checks
                ?? report.verification.criterion_results.flatMap((criterion) => (
                  criterion.checks.map((check) => ({
                    id: check.id,
                    criterion: criterion.id,
                    passed: check.passed,
                    error: check.error
                  }))
                ))
            }
          : report;
        await writeFile(path.resolve(output), writeJson(evidence), "utf8");
      }
      process.stdout.write(options.has("json") ? writeJson(report) : `${formatCheck(report, { verbose: options.has("verbose") })}\n`);
      if (report.status === "fail") process.exitCode = 1;
      return;
    }
    case "lock": {
      assertOptions(options, ["json", "output"]);
      requirePositionals(positional, 1, 1, "seedspec lock <package-path> [--output <file>]");
      assertNotStdin(positional[0], "lock");
      const lock = await createLock([positional[0]]);
      const output = options.get("output");
      if (output) {
        const destination = await writeLock(lock, output);
        process.stdout.write(`Lockfile: ${destination}\n${formatLock(lock)}\n`);
        return;
      }
      process.stdout.write(options.has("json") ? writeJson(lock) : `${formatLock(lock)}\n`);
      return;
    }
    case "verify-lock": {
      assertOptions(options, ["json"]);
      requirePositionals(positional, 1, 1, "seedspec verify-lock <lock-file>");
      const lock = JSON.parse(await readFile(path.resolve(positional[0]), "utf8"));
      const report = await verifyLock(lock);
      process.stdout.write(options.has("json")
        ? writeJson(report)
        : `${formatLockVerification(report)}\n`);
      if (report.status !== "pass") process.exitCode = 1;
      return;
    }
    case "repin": {
      assertOptions(options, ["check", "json"]);
      requirePositionals(positional, 1, 1, "seedspec repin <package-path | SPEC.md> [--check] [--json]");
      assertNotStdin(positional[0], "repin");
      const report = await repinPackage(positional[0], { check: options.has("check") });
      process.stdout.write(options.has("json") ? writeJson(report) : `${formatRepin(report)}\n`);
      if (report.status === "drift") process.exitCode = 1;
      return;
    }
    case "modules": {
      const action = positional[0];
      if (action !== "sync") {
        throw new SeedSpecError("Usage: seedspec modules sync <package-path> [--write] [--allow-todo] [--json]", {
          code: "INVALID_ARGUMENTS"
        });
      }
      assertOptions(options, ["write", "allow-todo", "json"]);
      requirePositionals(positional, 2, 2, "seedspec modules sync <package-path> [--write] [--allow-todo] [--json]");
      assertNotStdin(positional[1], "modules sync");
      const report = await syncModules(positional[1], {
        write: options.has("write"),
        allowTodo: options.has("allow-todo")
      });
      process.stdout.write(options.has("json") ? writeJson(report) : `${formatModuleSync(report)}\n`);
      return;
    }
    case "get": {
      assertOptions(options, ["digest", "output"]);
      requirePositionals(
        positional,
        1,
        1,
        "seedspec get <package-path> --digest sha256:... --output <dir>"
      );
      assertNotStdin(positional[0], "get");
      const fetched = await getPackage(positional[0], {
        digest: options.get("digest"),
        output: options.get("output")
      });
      process.stdout.write(
        `Fetched ${fetched.id}@${fetched.version}\nDigest: ${fetched.digest}\nOutput: ${fetched.output}\n`
      );
      return;
    }
    case "preview": {
      assertOptions(options, ["port", "evaluate", "workspace"]);
      requirePositionals(
        positional,
        1,
        1,
        "seedspec preview <package-path> [--port <number>] [--evaluate <script> --workspace <dir>]"
      );
      assertNotStdin(positional[0], "preview");
      const port = Number(options.get("port") ?? 8787);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new SeedSpecError("Preview port must be an integer from 1 to 65535", {
          code: "INVALID_ARGUMENTS"
        });
      }
      const server = await startPreviewServer(positional[0], {
        port,
        evaluate: options.get("evaluate"),
        workspace: options.get("workspace")
      });
      process.stdout.write(`SeedSpec preview: ${server.url}\n`);
      await new Promise(() => {});
      return;
    }
    case "project": {
      assertOptions(options, ["file", "profile", "set", "enable", "json"]);
      requirePositionals(
        positional,
        1,
        1,
        "seedspec project <package-path> [--file <project.yaml>] [--profile <id>] [--set <id=value>] [--enable <id>]"
      );
      assertNotStdin(positional[0], "project");
      const { file, project } = await loadOrCreateProject(positional[0], options.get("file"));
      const updated = applyProjectUpdates(project, {
        profile: options.get("profile"),
        sets: options.get("set") ?? [],
        enable: options.get("enable") ?? []
      });
      updated.package = {
        path: path.resolve(positional[0]),
        digest: null
      };
      const report = await validateProject(updated, positional[0]);
      if (report.status === "fail") {
        process.stdout.write(options.has("json")
          ? writeJson({ ...report, file })
          : `${formatProject(report, file)}\n`);
        process.exitCode = 1;
        return;
      }
      updated.package.digest = report.package.digest;
      await saveProject(file, updated);
      const saved = await validateProject(updated, positional[0]);
      process.stdout.write(options.has("json")
        ? writeJson({ ...saved, file })
        : `${formatProject(saved, file)}\n`);
      return;
    }
    case "skill": {
      assertOptions(options, ["output"]);
      requirePositionals(positional, 0, 0, "seedspec skill [--output <path>]");
      const skillPath = new URL("../skills/implement-seedspec/SKILL.md", import.meta.url);
      const output = options.get("output");
      if (!output) {
        process.stdout.write(await readFile(skillPath, "utf8"));
        return;
      }
      const destination = path.resolve(output);
      const target = destination.endsWith(".md")
        ? destination
        : path.join(destination, "SKILL.md");
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(skillPath, target);
      process.stdout.write(`Skill: ${target}\n`);
      return;
    }
    case "install": {
      const action = positional[0];
      if (action === "verify") {
        assertOptions(options, ["dir", "json"]);
        requirePositionals(positional, 1, 1, "seedspec install verify [--dir <project>] [--json]");
        const report = await verifyInstall({ directory: options.get("dir") });
        process.stdout.write(options.has("json")
          ? writeJson(report)
          : `${formatInstallVerification(report)}\n`);
        if (report.status !== "pass") process.exitCode = 1;
        return;
      }
      if (action === "sync") {
        assertOptions(options, ["dir", "dry-run", "json"]);
        requirePositionals(positional, 1, 1, "seedspec install sync [--dir <project>] [--dry-run] [--json]");
        const synced = await syncInstall({
          directory: options.get("dir"),
          dryRun: options.has("dry-run")
        });
        process.stdout.write(options.has("json")
          ? writeJson(synced)
          : `${synced.packages.length === 0
            ? `No packages recorded in ${synced.lock}`
            : synced.packages.map(formatInstall).join("\n\n")}\n`);
        return;
      }
      assertOptions(options, ["harness", "dir", "force", "dry-run", "json"]);
      requirePositionals(
        positional,
        1,
        1,
        "seedspec install <package-path | SPEC.md> [--harness <id>]... [--dir <project>] [--force] [--dry-run] [--json]"
      );
      assertNotStdin(positional[0], "install");
      const installed = await installPackage(positional[0], {
        directory: options.get("dir"),
        harnesses: options.get("harness") ?? [],
        force: options.has("force"),
        dryRun: options.has("dry-run")
      });
      process.stdout.write(options.has("json") ? writeJson(installed) : `${formatInstall(installed)}\n`);
      return;
    }
    case "conformance": {
      assertOptions(options, ["json", "output"]);
      requirePositionals(
        positional,
        0,
        1,
        "seedspec conformance [cases.yaml] [--json] [--output <report.json>]"
      );
      const result = positional[0]
        ? await runConformanceSuite(positional[0])
        : await runBundledConformanceSuite();
      const json = writeJson(result);
      const output = options.get("output");
      if (output) await writeFile(path.resolve(output), json, "utf8");
      process.stdout.write(options.has("json")
        ? json
        : `${formatConformanceResult(result)}${output ? `\nReport: ${path.resolve(output)}` : ""}\n`);
      if (result.status !== "conformant") process.exitCode = 1;
      return;
    }
    case "version": {
      assertOptions(options, ["json"]);
      requirePositionals(positional, 0, 0, "seedspec version [--json]");
      const versions = {
        protocol_version: protocolVersion,
        protocol_release: protocolRelease.release_id,
        protocol_release_digest: protocolReleaseDigest,
        protocol_package_version: protocolPackageVersion,
        conformance_suite_version: conformanceSuiteVersion,
        runtime_version: runtimeVersion,
        cli_version: CLI_VERSION
      };
      process.stdout.write(options.has("json")
        ? writeJson(versions)
        : [
            `SeedSpec CLI: ${versions.cli_version}`,
            `Runtime: ${versions.runtime_version}`,
            `Protocol family: ${versions.protocol_version}`,
            `Exact protocol release: ${versions.protocol_release}`,
            `Protocol release digest: ${versions.protocol_release_digest}`,
            `Protocol schema package: ${versions.protocol_package_version}`,
            `Conformance suite: ${versions.conformance_suite_version}`
          ].join("\n") + "\n");
      return;
    }
    default:
      throw new SeedSpecError(`Unknown command: ${command}`, { code: "UNKNOWN_COMMAND" });
  }
}

run().catch((error) => {
  process.stderr.write(`Error: ${formatError(error)}\n`);
  process.exitCode = 1;
});
