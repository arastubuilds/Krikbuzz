/** Decides whether a chat message may be posted. */
export type Moderator = (text: string) => boolean | Promise<boolean>;

/**
 * Runs moderators in order and stops at the first refusal, so cheap ones go first.
 * The Gemini check belongs here, after `localFilter`. It must have its own time
 * limit and decide what to do when Gemini does not answer.
 */
export function inOrder(...moderators: Moderator[]): Moderator {
  return async (text) => {
    for (const allowed of moderators) if (!(await allowed(text))) return false;
    return true;
  };
}

// Matched as whole words after `simplify`, so Scunthorpe and "Alastair Cook" are fine.
const ABUSE = new RegExp(
  `(?<![\\p{L}\\p{M}])(?:${[
    // English
    'f+u+c+k+(?:e[rd]s?|ing?|s|off|u|you)?', 'motherf\\w+', 'f ?ck\\w*', 'sh t', 'b tch\\w*', 'fuk\\w*', 'stfu', 'shit(?:s|ty|head)?', 'bullshit',
    'bitch(?:es)?', 'bastards?', 'ass+hole?s?', 'arseholes?', 'cunts?', 'dickheads?', 'wankers?', 'sluts?', 'whores?', 'retard(?:s|ed)?',
    'n[i]gg(?:er|a)s?', 'fag+(?:ots?|s)?', 'pakis?', 'kys', 'kill (?:your ?self|urself)', 'go (?:and )?die',
    // Hindi in Latin letters
    'm[ae]+d[ae]r?ch?[oa]+d\\w*', '(?:be?he?n|bhen|bahan)ch?[oa]+d\\w*', 'ch[uo]+t[iy]+[iy]*a+(?:pa)?s?', 'bh?o+sa?d[iy]\\w*', 'ga+ndu+', 'gaa?nd',
    'randi', 'hara+mi', 'haramza+d[aei]', 'la+[uw]da', 'loda', 'jhat+u',
    // Hindi
    'मादरचोद', 'बहनचोद', 'भेनचोद', 'चूतिया', 'चुतिया', 'भोसड\\u093c?ी(?: ?के)?', 'गांडू', 'रंडी', 'हरामी', 'हरामज\\u093c?ादा',
  ].join('|')})(?![\\p{L}\\p{M}])`,
  'u',
);
// These words are fine about a shot or an over, and abuse when aimed at someone.
const AIMED =
  /\b(?:you|u|ur|youre|your an?)(?: (?:are|r|all|such|just|an?|so|absolute|total|complete|bloody|stupid|dumb))* (?:idiots?|morons?|stupid|dumb|losers?|scum|trash|garbage|pathetic|worthless|disgusting|ugly)\b/;
const THREAT = /\b(?:i|we)(?: am| will|ll| m|m)?(?: going to| gonna)? (?:kill|murder|rape|stab) (?:you|u)\b/;

/** A letter held down, as in "biiitch". */
const STRETCHED = /(\p{L})\1{2,}/gu;

/** A fast first pass for plain abuse. It cannot read context, which is the AI's job. */
export const localFilter: Moderator = (text) => {
  const plain = simplify(text);
  const joined = plain.replace(/(?<![\p{L}\p{M}])\p{L}(?: \p{L}(?![\p{L}\p{M}])){2,}/gu, (letters) => letters.replaceAll(' ', ''));
  return ![plain, joined, plain.replace(STRETCHED, '$1')].some((t) => ABUSE.test(t) || AIMED.test(t) || THREAT.test(t));
};

const LOOKALIKES: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

/** Undoes the usual disguises: f.u.c.k, sh1t, B!TCH, accents and invisible characters. */
function simplify(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f\p{Cf}'’]/gu, '')
    // Only inside a word, so "4 runs" and "out!" keep their meaning.
    .replace(/(?<=\p{L})[013457@$!](?=[\p{L}@$!\d])|[@$](?=\p{L})/gu, (c) => LOOKALIKES[c]!)
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}
