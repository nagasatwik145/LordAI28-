const STOP_WORDS = new Set([
  "about",
  "after",
  "also",
  "and",
  "are",
  "for",
  "from",
  "have",
  "into",
  "just",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "this",
  "with",
  "would",
  "your",
]);

function tokens(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word)),
  );
}

function overlap(left: string, right: string): number {
  const a = tokens(left);
  const b = tokens(right);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / Math.min(a.size, b.size);
}

function hasNegation(value: string): boolean {
  return /\b(no|not|never|don't|doesn't|didn't|cannot|can't|won't|dislike|hate)\b/i.test(value);
}

export function arePossibleDuplicates(left: string, right: string): boolean {
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  return (
    hasNegation(left) === hasNegation(right) &&
    (normalize(left) === normalize(right) || overlap(left, right) >= 0.82)
  );
}
