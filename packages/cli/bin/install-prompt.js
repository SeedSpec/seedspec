import { formatInstallTypes, normalizeInstallTypes } from "@seedspec/runtime";

export const TYPE_QUESTION = "Types to install (names, flags, or numbers; all; empty to cancel): ";
export const CONFIRM_QUESTION = "Write these skills? [y/N] ";

export function parseTypeAnswer(answer, summary) {
  const words = String(answer).split(/[\s,]+/u).filter(Boolean).map((word) => {
    const bare = word.replace(/^--/u, "");
    if (/^\d+$/u.test(bare)) {
      const entry = summary.types[Number(bare) - 1];
      if (!entry) throw new Error(`No type numbered ${bare}`);
      return entry.type;
    }
    return bare;
  });
  return words.length === 0 ? null : normalizeInstallTypes(words);
}

export function numberedTypes(summary) {
  const [heading, ...rows] = formatInstallTypes(summary).split("\n");
  let index = 0;
  return [heading, ...rows.map((row) => (row.startsWith("  ") && index < summary.types.length
    ? `  ${String(++index).padStart(2)})${row.slice(1)}`
    : row))].join("\n");
}

export async function chooseInstallTypes({ summary, ask, write, attempts = 3 }) {
  write(`${numberedTypes(summary)}\n`);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return parseTypeAnswer(await ask(TYPE_QUESTION), summary);
    } catch (error) {
      write(`${error.message}\n`);
    }
  }
  return null;
}

export async function confirmInstall({ ask }) {
  return /^y(?:es)?$/iu.test((await ask(CONFIRM_QUESTION)).trim());
}
