/**
 * Spoken numbers in English, Hindi (Devanagari or romanised) and the
 * Devanagari spellings Chrome's hi-IN recogniser gives English words:
 *   "क्लोरीन तीन दशमलव छह पीपीएम"  → ["3.6"]
 *   "chlorine three point six ppm"  → ["3.6"]
 *   "pH ७.२"                        → ["7.2"]
 *   "थ्री पॉइंट फाइव"               → ["3.5"]
 * Browser-safe (no server imports): a per-field mic uses it to fill a
 * reading instantly, and the server uses it before asking an AI.
 */

const DIGITS = {
  // English
  zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  // Hindi, Devanagari
  'शून्य': 0, 'सुन्न': 0, 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'छः': 6, 'छे': 6, 'छै': 6,
  'सात': 7, 'आठ': 8, 'नौ': 9,
  // Hindi, romanised
  shunya: 0, ek: 1, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhah: 6, chhe: 6, saat: 7, aath: 8, nau: 9,
  // English words as hi-IN writes them in Devanagari
  'जीरो': 0, 'ज़ीरो': 0, 'वन': 1, 'टू': 2, 'थ्री': 3, 'फोर': 4, 'फ़ोर': 4, 'फाइव': 5, 'फ़ाइव': 5, 'सिक्स': 6, 'सेवन': 7, 'एट': 8, 'नाइन': 9,
};
const TEENS_AND_TENS = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  'दस': 10, 'ग्यारह': 11, 'बारह': 12, 'तेरह': 13, 'चौदह': 14, 'पंद्रह': 15, 'पन्द्रह': 15, 'सोलह': 16, 'सत्रह': 17, 'अठारह': 18, 'उन्नीस': 19,
  'बीस': 20, 'तीस': 30, 'चालीस': 40, 'पचास': 50, 'साठ': 60, 'सत्तर': 70, 'अस्सी': 80, 'नब्बे': 90,
  das: 10, gyarah: 11, barah: 12, bees: 20, tees: 30, chalis: 40, pachas: 50, saath: 60, sattar: 70, assi: 80, nabbe: 90,
  'टेन': 10, 'ट्वेंटी': 20,
};
const HUNDRED = new Set(['hundred', 'सौ', 'sau', 'हंड्रेड']);
const POINT = new Set(['point', 'दशमलव', 'पॉइंट', 'पॉइन्ट', 'प्वाइंट', 'प्वॉइंट', 'पोइंट', 'dashamlav', 'dashmalav']);

const DEVANAGARI_DIGITS = /[०-९]/g;

const value = (t) => (t in DIGITS ? DIGITS[t] : t in TEENS_AND_TENS ? TEENS_AND_TENS[t] : undefined);

/** Every number spoken in the text, as plain digit strings ("3.6", "410"). */
export function spokenNumbers(text) {
  const s = String(text)
    .replace(DEVANAGARI_DIGITS, (d) => String(d.charCodeAt(0) - 0x966))
    .toLowerCase()
    // "3 दशमलव 6", "3 point 6", "3 . 6"
    .replace(/(\d)\s*(?:point|दशमलव|पॉइंट|पॉइन्ट|प्वाइंट|\.)\s*(\d)/g, '$1.$2')
    .replace(/[,;!?।]/g, ' ');
  const tokens = s.split(/\s+/).filter(Boolean);
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^-?\d+(\.\d+)?$/.test(t)) {
      out.push(t);
      i++;
      continue;
    }
    // "point six" with no whole part → 0.6
    if (POINT.has(t) && value(tokens[i + 1]) !== undefined && value(tokens[i + 1]) < 10) {
      let dec = '';
      i++;
      while (i < tokens.length && value(tokens[i]) !== undefined && value(tokens[i]) < 10) dec += value(tokens[i++]);
      out.push(`0.${dec}`);
      continue;
    }
    if (value(t) === undefined && !HUNDRED.has(t)) {
      i++;
      continue;
    }
    let whole = 0;
    let current = 0;
    while (i < tokens.length && (value(tokens[i]) !== undefined || HUNDRED.has(tokens[i]))) {
      const tk = tokens[i++];
      if (HUNDRED.has(tk)) current = (current || 1) * 100;
      else current += value(tk);
    }
    whole += current;
    let num = String(whole);
    if (POINT.has(tokens[i])) {
      let dec = '';
      let j = i + 1;
      while (j < tokens.length && value(tokens[j]) !== undefined && value(tokens[j]) < 10) dec += value(tokens[j++]);
      if (dec) {
        num += `.${dec}`;
        i = j;
      }
    }
    out.push(num);
  }
  return out;
}

/** The one number in the text, or null when there is none or several. */
export function singleSpokenNumber(text) {
  const nums = spokenNumbers(text);
  return nums.length === 1 ? nums[0] : null;
}

export const hasDevanagari = (text) => /[ऀ-ॿ]/.test(String(text));
