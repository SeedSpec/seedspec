// Did-you-mean for module types: a known alias, or the closest candidate
// within two edits, singular or plural.
function editDistance(left, right) {
  const rows = Array.from({ length: left.length + 1 }, (_, index) => [index]);
  for (let column = 1; column <= right.length; column += 1) rows[0][column] = column;
  for (let row = 1; row <= left.length; row += 1) {
    for (let column = 1; column <= right.length; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      rows[row][column] = Math.min(
        rows[row - 1][column] + 1,
        rows[row][column - 1] + 1,
        rows[row - 1][column - 1] + cost
      );
      if (row > 1 && column > 1 && left[row - 1] === right[column - 2] && left[row - 2] === right[column - 1]) {
        rows[row][column] = Math.min(rows[row][column], rows[row - 2][column - 2] + 1);
      }
    }
  }
  return rows[left.length][right.length];
}

const TYPE_ALIASES = { eval: "evaluation", evals: "evaluation", profile: "implementation-profile", deps: "dependency" };

export function closestType(type, builtInTypes) {
  if (TYPE_ALIASES[type]) return TYPE_ALIASES[type];
  let best = null;
  for (const candidate of builtInTypes) {
    const distance = Math.min(
      editDistance(type, candidate),
      editDistance(type.replace(/(?:ies|s)$/u, (end) => (end === "ies" ? "y" : "")), candidate)
    );
    if (distance <= 2 && (best === null || distance < best.distance)) best = { candidate, distance };
  }
  return best?.candidate ?? null;
}
