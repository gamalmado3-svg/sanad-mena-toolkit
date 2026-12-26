/**
 * MENA data validation & extraction: IBAN (mod-97), phone numbers (libphonenumber-js), entity extraction.
 */
import { parsePhoneNumberFromString, findPhoneNumbersInText } from "libphonenumber-js/max";
import type { CountryCode } from "libphonenumber-js/max";
import { hijriToGregorian, HIJRI_MONTHS_AR } from "./hijri.ts";

export interface IbanCountry {
  name: string;
  length: number;
  bankStart?: number;
  bankLen?: number;
  example?: string;
}

/** IBAN registry entries for Arab countries + Turkey (length + bank code position where defined by SWIFT). */
export const IBAN_COUNTRIES: Record<string, IbanCountry> = {
  SA: { name: "Saudi Arabia", length: 24, bankStart: 4, bankLen: 2, example: "SA0380000000608010167519" },
  AE: { name: "United Arab Emirates", length: 23, bankStart: 4, bankLen: 3, example: "AE070331234567890123456" },
  QA: { name: "Qatar", length: 29, bankStart: 4, bankLen: 4, example: "QA58DOHB00001234567890ABCDEFG" },
  KW: { name: "Kuwait", length: 30, bankStart: 4, bankLen: 4, example: "KW81CBKU0000000000001234560101" },
  BH: { name: "Bahrain", length: 22, bankStart: 4, bankLen: 4, example: "BH67BMAG00001299123456" },
  OM: { name: "Oman", length: 23, bankStart: 4, bankLen: 3, example: "OM810180000001299123456" },
  JO: { name: "Jordan", length: 30, bankStart: 4, bankLen: 4, example: "JO94CBJO0010000000000131000302" },
  EG: { name: "Egypt", length: 29, bankStart: 4, bankLen: 4, example: "EG380019000500000000263180002" },
  IQ: { name: "Iraq", length: 23, bankStart: 4, bankLen: 3, example: "IQ98NBIQ850123456789012" },
  PS: { name: "Palestine", length: 29, bankStart: 4, bankLen: 4, example: "PS92PALS000000000400123456702" },
  LB: { name: "Lebanon", length: 28, bankStart: 4, bankLen: 4, example: "LB62099900000001001901229114" },
  LY: { name: "Libya", length: 25, bankStart: 4, bankLen: 3, example: "LY83002048000020100120361" },
  MA: { name: "Morocco", length: 28, bankStart: 4, bankLen: 3, example: "MA64011519000001205000534921" },
  TN: { name: "Tunisia", length: 24, bankStart: 4, bankLen: 2, example: "TN5910006035183598478831" },
  DZ: { name: "Algeria", length: 26, bankStart: 4, bankLen: 3, example: "DZ580002100001113000000570" },
  SD: { name: "Sudan", length: 18, bankStart: 4, bankLen: 2, example: "SD2129010501234001" },
  MR: { name: "Mauritania", length: 27, bankStart: 4, bankLen: 5, example: "MR1300020001010000123456753" },
  YE: { name: "Yemen", length: 30, bankStart: 4, bankLen: 4, example: "YE15CBYE0001018861234567891234" },
  TR: { name: "Turkey", length: 26, bankStart: 4, bankLen: 5, example: "TR330006100519786457841326" },
};

function mod97(str: string): number {
  let r = 0;
  for (const ch of str) {
    const v = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) r = (r * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  return r;
}

export interface IbanResult {
  valid: boolean;
  input: string;
  normalized: string;
  formatted: string;
  country: string | null;
  countryName: string | null;
  length: number;
  expectedLength: number | null;
  checkDigits: string | null;
  bban: string | null;
  bankCode: string | null;
  supportedRegistry: boolean;
  errors: string[];
}

export function validateIban(raw: string): IbanResult {
  const input = raw;
  const normalized = raw.replace(/[\s\-]/g, "").toUpperCase();
  const errors: string[] = [];
  const country = /^[A-Z]{2}/.test(normalized) ? normalized.slice(0, 2) : null;
  const meta = country ? IBAN_COUNTRIES[country] : undefined;
  const length = normalized.length;
  const expectedLength = meta ? meta.length : null;

  if (normalized.length < 5) errors.push("too_short");
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(normalized)) errors.push("invalid_characters_or_structure");
  if (!meta) errors.push("unsupported_country");
  else if (normalized.length !== meta.length) errors.push(`wrong_length: expected ${meta.length}, got ${normalized.length}`);

  let checkOk = false;
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{6,}$/.test(normalized)) {
    checkOk = mod97(normalized.slice(4) + normalized.slice(0, 4)) === 1;
  }
  if (!checkOk) errors.push("checksum_failed_mod97");

  const valid = errors.length === 0;
  const bban = normalized.length > 4 ? normalized.slice(4) : null;
  const bankCode = meta && meta.bankStart !== undefined && meta.bankLen !== undefined && normalized.length >= meta.bankStart + meta.bankLen
    ? normalized.slice(meta.bankStart, meta.bankStart + meta.bankLen)
    : null;
  const formatted = normalized.replace(/(.{4})/g, "$1 ").trim();

  return {
    valid,
    input,
    normalized,
    formatted,
    country,
    countryName: meta ? meta.name : null,
    length,
    expectedLength,
    checkDigits: normalized.length >= 4 ? normalized.slice(2, 4) : null,
    bban,
    bankCode,
    supportedRegistry: !!meta,
    errors,
  };
}

export interface PhoneResult {
  input: string;
  valid: boolean;
  possible: boolean;
  country: string | null;
  countryName: string | null;
  callingCode: string | null;
  nationalNumber: string | null;
  e164: string | null;
  international: string | null;
  national: string | null;
  type: string | null;
  defaultRegionUsed: string;
}

const regionNames = (() => {
  try {
    const dn = new Intl.DisplayNames(["en"], { type: "region" });
    return (code: string) => dn.of(code) ?? code;
  } catch {
    return (code: string) => code;
  }
})();

export function parsePhone(raw: string, region = "SA"): PhoneResult {
  const defaultRegionUsed = (region || "SA").toUpperCase();
  const phone = parsePhoneNumberFromString(raw.trim(), { defaultCountry: defaultRegionUsed as CountryCode });
  if (!phone) {
    return {
      input: raw, valid: false, possible: false, country: null, countryName: null, callingCode: null,
      nationalNumber: null, e164: null, international: null, national: null, type: null, defaultRegionUsed,
    };
  }
  const country = phone.country || null;
  let type: string | null = null;
  try {
    type = phone.getType() || null;
  } catch {
    type = null;
  }
  return {
    input: raw,
    valid: phone.isValid(),
    possible: phone.isPossible(),
    country,
    countryName: country ? regionNames(country) : null,
    callingCode: phone.countryCallingCode || null,
    nationalNumber: phone.nationalNumber || null,
    e164: phone.number ? (phone.number.startsWith("+") ? phone.number : `+${phone.number}`) : null,
    international: phone.formatInternational ? phone.formatInternational() : null,
    national: phone.formatNational ? phone.formatNational() : null,
    type: type ? type.toLowerCase() : null,
    defaultRegionUsed,
  };
}

/* ----------------------------- Entity extraction ----------------------------- */

const CURRENCY_MAP: Array<[RegExp, string]> = [
  [/^(ر\.?\s?س\.?|ريال(?:\s+سعودي)?|SAR|﷼)$/i, "SAR"],
  [/^(د\.?\s?إ\.?|درهم(?:\s+إماراتي)?|AED)$/i, "AED"],
  [/^(ر\.?\s?ق\.?|ريال\s+قطري|QAR)$/i, "QAR"],
  [/^(د\.?\s?ك\.?|دينار\s+كويتي|KWD)$/i, "KWD"],
  [/^(د\.?\s?ب\.?|دينار\s+بحريني|BHD)$/i, "BHD"],
  [/^(ر\.?\s?ع\.?|ريال\s+عماني|OMR)$/i, "OMR"],
  [/^(د\.?\s?أ\.?|دينار\s+أردني|JOD)$/i, "JOD"],
  [/^(ج\.?\s?م\.?|جنيه(?:\s+مصري)?|EGP)$/i, "EGP"],
  [/^(USD|\$)$/i, "USD"],
  [/^(EUR|€)$/i, "EUR"],
  [/^(GBP|£)$/i, "GBP"],
];

const CURRENCY_TOKEN = "(?:ر\\.?\\s?س\\.?|ريال(?:\\s+سعودي)?|د\\.?\\s?إ\\.?|درهم(?:\\s+إماراتي)?|ر\\.?\\s?ق\\.?|ريال\\s+قطري|د\\.?\\s?ك\\.?|دينار\\s+كويتي|د\\.?\\s?ب\\.?|دينار\\s+بحريني|ر\\.?\\s?ع\\.?|ريال\\s+عماني|د\\.?\\s?أ\\.?|دينار\\s+أردني|ج\\.?\\s?م\\.?|جنيه(?:\\s+مصري)?|SAR|AED|QAR|KWD|BHD|OMR|JOD|EGP|USD|EUR|GBP|\\$|€|£)";
const NUMBER_TOKEN = "(?:[0-9\\u0660-\\u0669\\u06F0-\\u06F9][0-9,\\.\\u066B\\u066C\\u0660-\\u0669\\u06F0-\\u06F9]*)";

function normalizeDigits(s: string): string {
  return s.replace(/[\u0660-\u0669]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x0660 + 48)).replace(/[\u06F0-\u06F9]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x06f0 + 48));
}

function parseAmountToken(numRaw: string): number | null {
  let s = normalizeDigits(numRaw).replace(/[\u066C\u066B]/g, (c) => (c === "\u066C" ? "," : "."));
  s = s.replace(/,/g, "");
  // keep only the last dot as decimal separator if the string has multiple dots
  const parts = s.split(".");
  if (parts.length > 2) s = parts.slice(0, -1).join("") + "." + parts[parts.length - 1];
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function matchCurrency(token: string): string | null {
  const t = token.trim();
  for (const [re, code] of CURRENCY_MAP) if (re.test(t)) return code;
  return null;
}

export interface ExtractedEntities {
  emails: string[];
  ibans: Array<{ raw: string; normalized: string; valid: boolean; country: string | null; formatted: string }>;
  phones: Array<{ raw: string; e164: string; international: string; country: string | null; valid: boolean; type: string | null }>;
  dates: Array<{ raw: string; iso: string; calendar: "gregorian" }>;
  hijriDates: Array<{ raw: string; hijri: string; gregorian: string | null; valid: boolean }>;
  amounts: Array<{ raw: string; amount: number | null; currency: string | null }>;
  counts: { emails: number; ibans: number; validIbans: number; phones: number; dates: number; hijriDates: number; amounts: number };
}

export function extractEntities(text: string, region = "SA"): ExtractedEntities {
  const emails = Array.from(new Set((text.match(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g) || []).map((e) => e.toLowerCase().replace(/\.+$/, ""))));

  // IBANs (allow space/hyphen grouping)
  const ibanMap = new Map<string, { raw: string; normalized: string; valid: boolean; country: string | null; formatted: string }>();
  const ibanRe = /\b[A-Za-z]{2}\d{2}(?:[ \-]?[A-Za-z0-9]{2,4}){2,8}\b/g;
  for (const m of text.matchAll(ibanRe)) {
    const raw = m[0];
    const norm = raw.replace(/[\s\-]/g, "").toUpperCase();
    const country = norm.slice(0, 2);
    if (!IBAN_COUNTRIES[country]) continue;
    if (norm.length < 15 || norm.length > 34) continue;
    const res = validateIban(norm);
    if (ibanMap.has(norm)) continue;
    ibanMap.set(norm, { raw, normalized: norm, valid: res.valid, country, formatted: res.formatted });
  }
  const ibans = Array.from(ibanMap.values());

  // Phones (libphonenumber-js)
  const phoneMap = new Map<string, { raw: string; e164: string; international: string; country: string | null; valid: boolean; type: string | null }>();
  try {
    const found = findPhoneNumbersInText(text, region.toUpperCase() as CountryCode);
    for (const f of found) {
      const p = f.number;
      if (!p.number) continue;
      if (phoneMap.has(p.number)) continue;
      let type: string | null = null;
      try { type = p.getType() || null; } catch { type = null; }
      phoneMap.set(p.number, {
        raw: text.slice(f.startsAt, f.endsAt),
        e164: p.number.startsWith("+") ? p.number : `+${p.number}`,
        international: p.formatInternational(),
        country: p.country || null,
        valid: p.isValid(),
        type: type ? type.toLowerCase() : null,
      });
    }
  } catch { /* ignore */ }
  const phones = Array.from(phoneMap.values());

  // Gregorian dates
  const dates: Array<{ raw: string; iso: string; calendar: "gregorian" }> = [];
  const seenDates = new Set<string>();
  const pushDate = (raw: string, y: number, mo: number, d: number) => {
    if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return;
    const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (seenDates.has(iso)) return;
    seenDates.add(iso);
    dates.push({ raw, iso, calendar: "gregorian" });
  };
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) pushDate(m[0], +m[1], +m[2], +m[3]);
  for (const m of text.matchAll(/\b(\d{1,2})[\/\.](\d{1,2})[\/\.](\d{4})\b/g)) {
    const a = +m[1], b = +m[2];
    if (a <= 31 && b <= 12) pushDate(m[0], +m[3], b, a);
  }

  // Hijri dates: "<day> <month name> <year> [هـ|AH]"
  const hijriDates: Array<{ raw: string; hijri: string; gregorian: string | null; valid: boolean }> = [];
  const monthAlt = HIJRI_MONTHS_AR.join("|");
  const hijriRe = new RegExp(`(\\d{1,2})\\s+(${monthAlt})\\s+(\\d{4})\\s*(?:هـ|ه\\.?|AH)?`, "g");
  for (const m of text.matchAll(hijriRe)) {
    const d = +m[1], y = +m[3];
    const mo = HIJRI_MONTHS_AR.indexOf(m[2]) + 1;
    const hijri = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    try {
      const g = hijriToGregorian(hijri);
      hijriDates.push({ raw: m[0].trim(), hijri, gregorian: g.gregorian.date, valid: true });
    } catch {
      hijriDates.push({ raw: m[0].trim(), hijri, gregorian: null, valid: false });
    }
  }

  // Amounts: prefix currency or suffix currency (non-overlapping, left-most wins)
  const amounts: Array<{ raw: string; amount: number | null; currency: string | null }> = [];
  const prefixRe = new RegExp(`(?<![\\p{L}\\p{N}])(${CURRENCY_TOKEN})\\s?(${NUMBER_TOKEN})`, "gu");
  const suffixRe = new RegExp(`(?<![\\p{L}\\p{N}])(${NUMBER_TOKEN})\\s?(${CURRENCY_TOKEN})(?![\\p{L}])`, "gu");
  type Cand = { start: number; end: number; cur: string; amt: number; curTok: string; numTok: string };
  const cands: Cand[] = [];
  for (const m of text.matchAll(prefixRe)) {
    const cur = matchCurrency(m[1]);
    const amt = parseAmountToken(m[2]);
    if (cur !== null && amt !== null) cands.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, cur, amt, curTok: m[1], numTok: m[2] });
  }
  for (const m of text.matchAll(suffixRe)) {
    const cur = matchCurrency(m[2]);
    const amt = parseAmountToken(m[1]);
    if (cur !== null && amt !== null) cands.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, cur, amt, curTok: m[2], numTok: m[1] });
  }
  cands.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  let lastEnd = -1;
  for (const c of cands) {
    if (c.start < lastEnd) continue;
    lastEnd = c.end;
    amounts.push({ raw: `${c.numTok} ${c.curTok}`, amount: c.amt, currency: c.cur });
  }

  return {
    emails,
    ibans,
    phones,
    dates,
    hijriDates,
    amounts,
    counts: {
      emails: emails.length,
      ibans: ibans.length,
      validIbans: ibans.filter((i) => i.valid).length,
      phones: phones.length,
      dates: dates.length,
      hijriDates: hijriDates.length,
      amounts: amounts.length,
    },
  };
}
