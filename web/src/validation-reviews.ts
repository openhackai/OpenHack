/** One reviewer's part of a finding's validation reason, as the scanner writes it. */
export interface Review {
  role: "advocate" | "validator" | "judge";
  verdict: string;
  /** The first sentence: the reviewer's main point. */
  lead: string;
  /** Everything after it, or "" when there is one sentence. */
  rest: string;
}

/** Split off the first sentence. Full stops inside `code` and in short forms do not end one. */
export function splitLead(text: string): [lead: string, rest: string] {
  let code = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n" && !code) return [text.slice(0, i).trim(), text.slice(i).trim()];
    if (text[i] === "`") code = !code;
    if (code || !/[.!?]/.test(text[i]!) || !/^\s+["'(`*]*[A-Z`]/.test(text.slice(i + 1, i + 8))) continue;
    if (/\b(e\.g|i\.e|etc|vs|cf|no)\.$/i.test(text.slice(0, i + 1))) continue;
    return [text.slice(0, i + 1), text.slice(i + 1).trim()];
  }
  return [text, ""];
}

/** The Advocate, Validator and Judge reviews, or null when the reason is not written that way. */
export function parseReviews(text: string): { reviews: Review[]; withheld?: string } | null {
  const matches = [...text.matchAll(/^(Advocate|Validator|Judge): (validated|uncertain|rejected|missing) — /gm)];
  if (matches.map((match) => match[1]).join(",") !== "Advocate,Validator,Judge" || matches[0]!.index !== 0) return null;
  let withheld: string | undefined;
  const reviews = matches.map((match, i) => {
    let body = text.slice(match.index + match[0].length, matches[i + 1]?.index).trim();
    if (i === 2) {
      const note = /(?:^|\n)Confirmation withheld: ([\s\S]+)$/.exec(body);
      if (note) { withheld = note[1]!.trim(); body = body.slice(0, note.index).trim(); }
    }
    const [lead, rest] = splitLead(body);
    return { role: match[1]!.toLowerCase() as Review["role"], verdict: match[2]!, lead, rest };
  });
  return { reviews, withheld };
}
