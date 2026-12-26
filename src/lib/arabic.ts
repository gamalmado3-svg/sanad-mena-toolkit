/**
 * Deterministic Arabic text utilities (no external services, no LLM).
 */

export interface NormalizeOptions {
  /** Remove tashkeel / Quranic marks (default true) */
  stripDiacritics?: boolean;
  /** Unify alef variants أ إ آ ٱ -> ا (default true) */
  unifyAlef?: boolean;
  /** Unify alef maqsura ى -> ي (default true) */
  unifyYaa?: boolean;
  /** Unify ta marbuta ة -> ه (default false) */
  unifyTaMarbuta?: boolean;
  /** Unify hamza carriers ؤ -> و and ئ -> ي (default false) */
  unifyHamza?: boolean;
  /** Digit conversion: latin (default) converts ٠-٩ / ۰-۹ to 0-9; keep leaves them */
  digits?: "latin" | "keep";
  /** Collapse whitespace and trim (default true) */
  collapseWhitespace?: boolean;
  /** Remove tatweel ـ (default true) */
  removeTatweel?: boolean;
  /** Remove zero-width and bidi control characters (default true) */
  removeZeroWidth?: boolean;
}

const TASHKEEL_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/g;
const TATWEEL_RE = /\u0640/g;
const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
const ARABIC_INDIC_RE = /[\u0660-\u0669]/g;
const EXTENDED_ARABIC_INDIC_RE = /[\u06F0-\u06F9]/g;
const ARABIC_LETTER_RE = /[\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const LATIN_LETTER_RE = /[A-Za-z\u00C0-\u024F]/g;

const toLatinDigit = (ch: string): string =>
  String.fromCharCode(ch.charCodeAt(0) - (ch >= "\u06F0" ? 0x06f0 - 0x30 : 0x0660 - 0x30));

export function countArabicLetters(text: string): number {
  return (text.match(ARABIC_LETTER_RE) || []).length;
}

export function countLatinLetters(text: string): number {
  return (text.match(LATIN_LETTER_RE) || []).length;
}

export type ScriptLabel = "arabic" | "latin" | "mixed" | "none";

export function detectScript(text: string): { script: ScriptLabel; arabicRatio: number; arabicLetters: number; latinLetters: number } {
  const ar = countArabicLetters(text);
  const la = countLatinLetters(text);
  const total = ar + la;
  const ratio = total === 0 ? 0 : ar / total;
  let script: ScriptLabel = "none";
  if (total > 0) {
    if (ratio >= 0.6) script = "arabic";
    else if (ratio <= 0.1) script = "latin";
    else script = "mixed";
  }
  return { script, arabicRatio: Math.round(ratio * 10000) / 10000, arabicLetters: ar, latinLetters: la };
}

export interface NormalizedStats {
  originalLength: number;
  normalizedLength: number;
  changed: boolean;
  removedDiacritics: number;
  removedTatweel: number;
  removedZeroWidth: number;
  digitsConverted: number;
  collapsedSpaces: number;
  script: ScriptLabel;
  arabicRatio: number;
  tokens: number;
}

/** Core normalization with explicit, documented defaults. */
export function normalizeText(input: string, opts: NormalizeOptions = {}): { normalized: string; stats: NormalizedStats } {
  const o = {
    stripDiacritics: opts.stripDiacritics !== false,
    unifyAlef: opts.unifyAlef !== false,
    unifyYaa: opts.unifyYaa !== false,
    unifyTaMarbuta: opts.unifyTaMarbuta === true,
    unifyHamza: opts.unifyHamza === true,
    digits: opts.digits === "keep" ? "keep" : "latin",
    collapseWhitespace: opts.collapseWhitespace !== false,
    removeTatweel: opts.removeTatweel !== false,
    removeZeroWidth: opts.removeZeroWidth !== false,
  };

  let s = input;
  const originalLength = input.length;
  let removedDiacritics = 0;
  let removedTatweel = 0;
  let removedZeroWidth = 0;
  let digitsConverted = 0;

  if (o.stripDiacritics) {
    s = s.replace(TASHKEEL_RE, () => {
      removedDiacritics++;
      return "";
    });
  }
  if (o.removeTatweel) {
    s = s.replace(TATWEEL_RE, () => {
      removedTatweel++;
      return "";
    });
  }
  if (o.removeZeroWidth) {
    s = s.replace(ZERO_WIDTH_RE, () => {
      removedZeroWidth++;
      return "";
    });
  }
  if (o.digits === "latin") {
    s = s.replace(ARABIC_INDIC_RE, (ch) => {
      digitsConverted++;
      return toLatinDigit(ch);
    });
    s = s.replace(EXTENDED_ARABIC_INDIC_RE, (ch) => {
      digitsConverted++;
      return toLatinDigit(ch);
    });
  }
  if (o.unifyAlef) s = s.replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627");
  if (o.unifyYaa) s = s.replace(/\u0649/g, "\u064A");
  if (o.unifyTaMarbuta) s = s.replace(/\u0629/g, "\u0647");
  if (o.unifyHamza) s = s.replace(/\u0624/g, "\u0648").replace(/\u0626/g, "\u064A");

  let collapsedSpaces = 0;
  if (o.collapseWhitespace) {
    s = s.replace(/[ \t\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    collapsedSpaces = Math.max(0, originalLength - s.length);
  }

  const d = detectScript(s);
  const trimmed = s.trim();
  const tokens = trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;

  return {
    normalized: s,
    stats: {
      originalLength,
      normalizedLength: s.length,
      changed: s !== input,
      removedDiacritics,
      removedTatweel,
      removedZeroWidth,
      digitsConverted,
      collapsedSpaces,
      script: d.script,
      arabicRatio: d.arabicRatio,
      tokens,
    },
  };
}

/** Aggressive search key: diacritics, tatweel, alef/yaa/ta-marbuta/hamza unified, digits latin, lowercased. */
export function searchKey(input: string): string {
  const { normalized } = normalizeText(input, {
    stripDiacritics: true,
    unifyAlef: true,
    unifyYaa: true,
    unifyTaMarbuta: true,
    unifyHamza: true,
    digits: "latin",
    collapseWhitespace: true,
    removeTatweel: true,
    removeZeroWidth: true,
  });
  return normalized.toLowerCase();
}

const TRANSLIT_MAP: Record<string, string> = {
  "\u0627": "a", "\u0623": "a", "\u0625": "a", "\u0622": "a", "\u0671": "a",
  "\u0628": "b", "\u062A": "t", "\u062B": "th", "\u062C": "j", "\u062D": "h", "\u062E": "kh",
  "\u062F": "d", "\u0630": "dh", "\u0631": "r", "\u0632": "z", "\u0633": "s", "\u0634": "sh",
  "\u0635": "s", "\u0636": "d", "\u0637": "t", "\u0638": "z", "\u0639": "a", "\u063A": "gh",
  "\u0641": "f", "\u0642": "q", "\u0643": "k", "\u0644": "l", "\u0645": "m", "\u0646": "n",
  "\u0647": "h", "\u0648": "w", "\u064A": "y", "\u0649": "a", "\u0629": "a", "\u0621": "",
  "\u0624": "w", "\u0626": "y",
};

/** Arabic -> Latin transliteration (deterministic consonant mapping; not a romanization standard). */
export function transliterateArabic(input: string): string {
  let s = input.replace(ARABIC_INDIC_RE, (ch) => toLatinDigit(ch)).replace(EXTENDED_ARABIC_INDIC_RE, (ch) => toLatinDigit(ch));
  s = s.replace(TASHKEEL_RE, "").replace(TATWEEL_RE, "");
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    // lam-alef ligature (either explicit U+FEFB..U+FEFC or lam followed by alef)
    if (ch === "\u0644" && i + 1 < s.length && /[\u0627\u0623\u0625\u0622]/.test(s[i + 1])) {
      out += "la";
      i++;
      continue;
    }
    if (ch === "\uFEFB" || ch === "\uFEFC") {
      out += "la";
      continue;
    }
    const m = TRANSLIT_MAP[ch];
    if (m !== undefined) out += m;
    else out += ch;
  }
  return out;
}

export interface SlugOptions {
  separator?: "-" | "_";
  maxLength?: number;
  /** Keep existing Latin letters and digits from the input (default true) */
  keepLatin?: boolean;
}

export function slugify(input: string, opts: SlugOptions = {}): { slug: string; transliterated: string } {
  const separator = opts.separator === "_" ? "_" : "-";
  const maxLength = Math.min(Math.max(opts.maxLength ?? 80, 8), 200);
  const keepLatin = opts.keepLatin !== false;
  const transliterated = transliterateArabic(input).toLowerCase();
  let base = transliterated;
  if (!keepLatin) base = base.replace(/[a-z0-9]/g, " ");
  let slug = base
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, separator)
    .replace(new RegExp(`^${separator}+|${separator}+$`, "g"), "")
    .replace(new RegExp(`${separator}{2,}`, "g"), separator);
  if (slug.length > maxLength) {
    slug = slug.slice(0, maxLength);
    const cut = slug.lastIndexOf(separator);
    if (cut > Math.floor(maxLength * 0.6)) slug = slug.slice(0, cut);
    slug = slug.replace(new RegExp(`${separator}+$`), "");
  }
  return { slug, transliterated };
}

/** Arabic (PC 101) layout -> US QWERTY, unshifted keys. */
export const AR_TO_KEY: Record<string, string> = {
  "\u0636": "q", "\u0635": "w", "\u062B": "e", "\u0642": "r", "\u0641": "t", "\u063A": "y", "\u0639": "u", "\u0647": "i", "\u062E": "o", "\u062D": "p",
  "\u0634": "a", "\u0633": "s", "\u064A": "d", "\u0628": "f", "\u0644": "g", "\u0627": "h", "\u062A": "j", "\u0646": "k", "\u0645": "l", "\u0643": ";", "\u0637": "'",
  "\u0626": "z", "\u0621": "x", "\u0624": "c", "\u0631": "v", "\u0649": "n", "\u0629": "m", "\u0648": ",", "\u0632": ".", "\u0638": "/", "\u0630": "`",
  "\u0623": "h", "\u0625": "y", "\u0622": "n", "\u0640": "j", "\u060C": ",",
};

/** US QWERTY -> Arabic (PC 101) layout, unshifted keys. */
export const KEY_TO_AR: Record<string, string> = {
  q: "\u0636", w: "\u0635", e: "\u062B", r: "\u0642", t: "\u0641", y: "\u063A", u: "\u0639", i: "\u0647", o: "\u062E", p: "\u062D", "[": "\u062C", "]": "\u062F",
  a: "\u0634", s: "\u0633", d: "\u064A", f: "\u0628", g: "\u0644", h: "\u0627", j: "\u062A", k: "\u0646", l: "\u0645", ";": "\u0643", "'": "\u0637",
  z: "\u0626", x: "\u0621", c: "\u0624", v: "\u0631", b: "\u0644\u0627", n: "\u0649", m: "\u0629", ",": "\u0648", ".": "\u0632", "/": "\u0638", "`": "\u0630",
};

export type KeyboardDirection = "auto" | "ar2en" | "en2ar";

export function fixKeyboardLayout(
  input: string,
  direction: KeyboardDirection = "auto",
): { fixed: string; direction: "ar2en" | "en2ar" | "none"; mappedChars: number; note: string } {
  const d = detectScript(input);
  let dir: "ar2en" | "en2ar" | "none" = "none";
  if (direction === "ar2en" || direction === "en2ar") dir = direction;
  else if (d.arabicLetters > 0 && d.arabicRatio >= 0.3) dir = "ar2en";
  else if (/[;\[\]]/.test(input) && /[a-z]/i.test(input) && d.arabicLetters === 0) dir = "en2ar";

  if (dir === "none") {
    return { fixed: input, direction: "none", mappedChars: 0, note: "No Arabic text detected for auto mode. Pass direction=en2ar to convert Latin keys typed on an Arabic layout." };
  }
  let out = "";
  let mapped = 0;
  if (dir === "ar2en") {
    for (const ch of input) {
      // handle lam-alef ligature typed as two chars on some keyboards
      const m = AR_TO_KEY[ch];
      if (m !== undefined) {
        out += m;
        mapped++;
      } else out += ch;
    }
  } else {
    for (const ch of input) {
      const lower = ch.toLowerCase();
      const m = KEY_TO_AR[lower];
      if (m !== undefined) {
        out += m;
        mapped++;
      } else out += ch;
    }
  }
  return { fixed: out, direction: dir, mappedChars: mapped, note: dir === "ar2en" ? "Mapped Arabic layout characters to US QWERTY keys." : "Mapped US QWERTY keys to Arabic layout characters." };
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
