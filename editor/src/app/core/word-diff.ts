// What differs between two texts, word by word, for the two columns of the changes page
// (pages/change-field.ts): the words only the old text has, and the words only the new one has.

/** A run of a text: `changed` on the side it belongs to means the other side does not have it. */
export interface DiffPart {
  text: string;
  changed: boolean;
}

export interface WordDiff {
  before: DiffPart[];
  after: DiffPart[];
}

/**
 * The most word pairs compared (old words times new ones, after what the texts share at both ends
 * is set aside). Above it the whole texts are marked: the table of a longest common subsequence
 * grows with that product, and two long texts that differ everywhere say little word by word anyway.
 */
export const MAX_PAIRS = 250_000;

/** Words and the white space between them, in order; joined they give the text back. */
const tokens = (text: string): string[] => text.match(/\s+|\S+/g) ?? [];
const isSpace = (token: string): boolean => /^\s/.test(token);

/** Which of `a` are not in a longest common subsequence with `b`, and the same for `b`. */
function unmatched(a: string[], b: string[]): { a: boolean[]; b: boolean[] } {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const outA = a.map((_, i) => i >= start && i < endA);
  const outB = b.map((_, i) => i >= start && i < endB);
  const n = endA - start;
  const m = endB - start;
  if (!n || !m || n * m > MAX_PAIRS) return { a: outA, b: outB };
  // lengths[i][j]: the longest common subsequence of a[start + i ..] and b[start + j ..].
  const width = m + 1;
  const lengths = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lengths[i * width + j] =
        a[start + i] === b[start + j]
          ? lengths[(i + 1) * width + j + 1] + 1
          : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
    }
  }
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[start + i] === b[start + j]) {
      outA[start + i] = false;
      outB[start + j] = false;
      i++;
      j++;
    } else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return { a: outA, b: outB };
}

/**
 * One side's runs: each word with its mark, the space between two marked words marked with them
 * (so a phrase replaced reads as one piece), and neighbours of the same kind joined.
 */
function parts(all: string[], changedWords: boolean[]): DiffPart[] {
  const words: number[] = [];
  all.forEach((token, i) => {
    if (!isSpace(token)) words.push(i);
  });
  const changed = new Array<boolean>(all.length).fill(false);
  words.forEach((at, w) => (changed[at] = changedWords[w]));
  for (let w = 0; w + 1 < words.length; w++) {
    if (changedWords[w] && changedWords[w + 1]) changed.fill(true, words[w] + 1, words[w + 1]);
  }
  const out: DiffPart[] = [];
  all.forEach((token, i) => {
    const last = out.at(-1);
    if (last && last.changed === changed[i]) last.text += token;
    else out.push({ text: token, changed: changed[i] });
  });
  return out;
}

const whole = (text: string, changed: boolean): DiffPart[] => (text ? [{ text, changed }] : []);

/**
 * `before` and `after` cut into runs that are the same on both sides and runs that only one side
 * has, compared word by word (a word is what stands between white space, its punctuation with
 * it). Texts that differ only in their white space are marked whole; in texts too long to compare
 * (MAX_PAIRS), everything between what they share at their two ends is. An empty text has no runs.
 */
export function wordDiff(before: string, after: string): WordDiff {
  if (before === after) return { before: whole(before, false), after: whole(after, false) };
  const a = tokens(before);
  const b = tokens(after);
  const wordsA = a.filter((token) => !isSpace(token));
  const wordsB = b.filter((token) => !isSpace(token));
  const marks = unmatched(wordsA, wordsB);
  if (!marks.a.includes(true) && !marks.b.includes(true))
    return { before: whole(before, true), after: whole(after, true) };
  return { before: parts(a, marks.a), after: parts(b, marks.b) };
}
