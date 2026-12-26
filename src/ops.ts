/**
 * Operation registry: schemas, examples, pricing and deterministic handlers.
 */
import { normalizeText, searchKey, slugify, fixKeyboardLayout, sha256Hex, detectScript } from "./lib/arabic.ts";
import { gregorianToHijri, hijriToGregorian, DateInputError } from "./lib/hijri.ts";
import { validateIban, parsePhone, extractEntities } from "./lib/mena.ts";

export class InputError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

type JsonSchema = Record<string, unknown>;

export interface OpSpec {
  slug: string;
  path: string;
  price: string;
  priceAmount: string;
  title: string;
  description: string;
  tag: string;
  methods: Array<"GET" | "POST">;
  params: Record<string, JsonSchema>;
  required: string[];
  exampleInput: Record<string, unknown>;
  exampleOutput: Record<string, unknown>;
  outputSchema: JsonSchema;
  run: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

export const MAX_TEXT = 20000;

/* --------------------------------- helpers --------------------------------- */

function getString(input: Record<string, unknown>, name: string, opts: { min?: number; max?: number; required?: boolean; default?: string } = {}): string {
  const { min = 1, max = MAX_TEXT, required = true, default: def } = opts;
  const raw = input[name];
  if (raw === undefined || raw === null || raw === "") {
    if (required) throw new InputError("missing_field", `Missing required field '${name}'`);
    return def ?? "";
  }
  if (typeof raw !== "string") throw new InputError("invalid_field", `Field '${name}' must be a string`);
  const s = raw;
  if (s.length < min) throw new InputError("invalid_field", `Field '${name}' must be at least ${min} characters`);
  if (s.length > max) throw new InputError("input_too_large", `Field '${name}' exceeds ${max} characters`, 413);
  return s;
}

function getBool(input: Record<string, unknown>, name: string, def: boolean): boolean {
  const raw = input[name];
  if (raw === undefined || raw === null || raw === "") return def;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "string") {
    if (/^(true|1|yes|on)$/i.test(raw)) return true;
    if (/^(false|0|no|off)$/i.test(raw)) return false;
  }
  throw new InputError("invalid_field", `Field '${name}' must be a boolean`);
}

function getInt(input: Record<string, unknown>, name: string, def: number, min: number, max: number): number {
  const raw = input[name];
  if (raw === undefined || raw === null || raw === "") return def;
  const n = typeof raw === "number" ? raw : typeof raw === "string" && /^-?\d+$/.test(raw.trim()) ? parseInt(raw, 10) : NaN;
  if (!Number.isInteger(n)) throw new InputError("invalid_field", `Field '${name}' must be an integer`);
  if (n < min || n > max) throw new InputError("invalid_field", `Field '${name}' must be between ${min} and ${max}`);
  return n;
}

function getEnum<T extends string>(input: Record<string, unknown>, name: string, values: readonly T[], def: T): T {
  const raw = input[name];
  if (raw === undefined || raw === null || raw === "") return def;
  const s = String(raw);
  const match = values.find((v) => v.toLowerCase() === s.toLowerCase());
  if (!match) throw new InputError("invalid_field", `Field '${name}' must be one of: ${values.join(", ")}`);
  return match;
}

const str = (description: string, extra: JsonSchema = {}): JsonSchema => ({ type: "string", description, ...extra });
const bool = (description: string, def: boolean): JsonSchema => ({ type: "boolean", description, default: def });
const en = (description: string, values: readonly string[], def?: string): JsonSchema => ({ type: "string", description, enum: values, ...(def ? { default: def } : {}) });
const int = (description: string, extra: JsonSchema = {}): JsonSchema => ({ type: "integer", description, ...extra });
const obj = (properties: Record<string, unknown>, required: string[] = []): JsonSchema => ({ type: "object", properties, required });

const SCRIPT = ["arabic", "latin", "mixed", "none"];

/* -------------------------------- operations -------------------------------- */

export const OPS: OpSpec[] = [
  {
    slug: "normalize_arabic",
    path: "/v1/arabic/normalize",
    price: "$0.005",
    priceAmount: "0.005",
    title: "Normalize Arabic text",
    description:
      "Normalize Arabic text deterministically: strip tashkeel/tatweel, unify alef and yaa, optionally unify ta marbuta and hamza, convert Arabic-Indic digits to 0-9, collapse whitespace. Returns normalized text, an aggressive search key, SHA-256 and change stats. Use before Arabic search, matching, dedupe or LLM input.",
    tag: "Arabic text",
    methods: ["GET", "POST"],
    params: {
      text: str("Arabic (or mixed) text to normalize, 1-20000 characters", { minLength: 1, maxLength: MAX_TEXT }),
      stripDiacritics: bool("Remove tashkeel and Quranic marks (default true)", true),
      unifyAlef: bool("Map أ إ آ ٱ to ا (default true)", true),
      unifyYaa: bool("Map ى to ي (default true)", true),
      unifyTaMarbuta: bool("Map ة to ه (default false)", false),
      unifyHamza: bool("Map ؤ to و and ئ to ي (default false)", false),
      digits: en("Digit conversion: latin (default) or keep", ["latin", "keep"], "latin"),
      collapseWhitespace: bool("Collapse whitespace and trim (default true)", true),
      removeTatweel: bool("Remove tatweel ـ (default true)", true),
      removeZeroWidth: bool("Remove zero-width and bidi control characters (default true)", true),
    },
    required: ["text"],
    exampleInput: { text: "  العَرَبِيَّةُ ٢٠٢٦  " },
    exampleOutput: {"normalized":"العربية 2026","searchKey":"العربيه 2026","sha256":"3a978416277a0ec71d5d863f5dd47fa4bd25fdbf656867b2a6b455cb8625461e","stats":{"originalLength":22,"normalizedLength":12,"changed":true,"removedDiacritics":6,"removedTatweel":0,"removedZeroWidth":0,"digitsConverted":4,"collapsedSpaces":10,"script":"arabic","arabicRatio":1,"tokens":2}},
    outputSchema: obj(
      {
        normalized: { type: "string" },
        searchKey: { type: "string" },
        sha256: { type: "string" },
        stats: obj(
          {
            originalLength: { type: "integer" },
            normalizedLength: { type: "integer" },
            changed: { type: "boolean" },
            removedDiacritics: { type: "integer" },
            removedTatweel: { type: "integer" },
            removedZeroWidth: { type: "integer" },
            digitsConverted: { type: "integer" },
            collapsedSpaces: { type: "integer" },
            script: { type: "string", enum: SCRIPT },
            arabicRatio: { type: "number" },
            tokens: { type: "integer" },
          },
          ["originalLength", "normalizedLength", "changed", "removedDiacritics", "digitsConverted", "script", "arabicRatio", "tokens"],
        ),
      },
      ["normalized", "searchKey", "sha256", "stats"],
    ),
    run: async (input) => {
      const text = getString(input, "text");
      const opts = {
        stripDiacritics: getBool(input, "stripDiacritics", true),
        unifyAlef: getBool(input, "unifyAlef", true),
        unifyYaa: getBool(input, "unifyYaa", true),
        unifyTaMarbuta: getBool(input, "unifyTaMarbuta", false),
        unifyHamza: getBool(input, "unifyHamza", false),
        digits: getEnum(input, "digits", ["latin", "keep"] as const, "latin"),
        collapseWhitespace: getBool(input, "collapseWhitespace", true),
        removeTatweel: getBool(input, "removeTatweel", true),
        removeZeroWidth: getBool(input, "removeZeroWidth", true),
      };
      const { normalized, stats } = normalizeText(text, opts);
      return { normalized, searchKey: searchKey(text), sha256: await sha256Hex(normalized), stats };
    },
  },
  {
    slug: "transliterate_arabic",
    path: "/v1/arabic/transliterate",
    price: "$0.005",
    priceAmount: "0.005",
    title: "Transliterate Arabic and build URL slugs",
    description:
      "Convert Arabic text to deterministic Latin transliteration and a URL-safe slug. Keeps existing Latin letters and digits, handles lam-alef, Arabic-Indic digits and punctuation. Use for filenames, URLs, ids and search aliases.",
    tag: "Arabic text",
    methods: ["GET", "POST"],
    params: {
      text: str("Arabic or mixed text to transliterate, 1-20000 characters", { minLength: 1, maxLength: MAX_TEXT }),
      separator: en("Separator between slug words (default '-')", ["-", "_"], "-"),
      maxLength: int("Maximum slug length, 8-200 (default 80)", { minimum: 8, maximum: 200, default: 80 }),
      keepLatin: bool("Keep existing Latin letters and digits in the slug (default true)", true),
    },
    required: ["text"],
    exampleInput: { text: "الرياض 2026" },
    exampleOutput: {"transliterated":"alryad 2026","slug":"alryad-2026","inputLength":11,"options":{"separator":"-","maxLength":80,"keepLatin":true}},
    outputSchema: obj(
      {
        transliterated: { type: "string" },
        slug: { type: "string" },
        inputLength: { type: "integer" },
        options: obj({ separator: { type: "string" }, maxLength: { type: "integer" }, keepLatin: { type: "boolean" } }, ["separator", "maxLength", "keepLatin"]),
      },
      ["transliterated", "slug", "inputLength"],
    ),
    run: async (input) => {
      const text = getString(input, "text");
      const separator = getEnum(input, "separator", ["-", "_"] as const, "-");
      const maxLength = getInt(input, "maxLength", 80, 8, 200);
      const keepLatin = getBool(input, "keepLatin", true);
      const { slug, transliterated } = slugify(text, { separator, maxLength, keepLatin });
      return { transliterated, slug, inputLength: text.length, options: { separator, maxLength, keepLatin } };
    },
  },
  {
    slug: "fix_arabic_keyboard",
    path: "/v1/arabic/keyboard-fix",
    price: "$0.005",
    priceAmount: "0.005",
    title: "Fix Arabic/English keyboard layout mix-ups",
    description:
      "Convert text typed on the wrong keyboard layout: Arabic PC-101 characters to US QWERTY keys (e.g. 'اثممخ' to 'hello'), or Latin keys typed on an Arabic layout back to Arabic (direction=en2ar). Deterministic mapping table, auto-detects Arabic input.",
    tag: "Arabic text",
    methods: ["GET", "POST"],
    params: {
      text: str("Text typed on the wrong keyboard layout, 1-20000 characters", { minLength: 1, maxLength: MAX_TEXT }),
      direction: en("Conversion direction: auto (default), ar2en or en2ar", ["auto", "ar2en", "en2ar"], "auto"),
    },
    required: ["text"],
    exampleInput: { text: "اثممخ" },
    exampleOutput: {"fixed":"hello","direction":"ar2en","mappedChars":5,"note":"Mapped Arabic layout characters to US QWERTY keys.","script":"arabic"},
    outputSchema: obj(
      {
        fixed: { type: "string" },
        direction: { type: "string", enum: ["ar2en", "en2ar", "none"] },
        mappedChars: { type: "integer" },
        script: { type: "string", enum: SCRIPT },
        note: { type: "string" },
      },
      ["fixed", "direction", "mappedChars", "script"],
    ),
    run: async (input) => {
      const text = getString(input, "text");
      const direction = getEnum(input, "direction", ["auto", "ar2en", "en2ar"] as const, "auto");
      const res = fixKeyboardLayout(text, direction);
      return { ...res, script: detectScript(text).script };
    },
  },
  {
    slug: "convert_hijri_date",
    path: "/v1/hijri/convert",
    price: "$0.005",
    priceAmount: "0.005",
    title: "Convert Gregorian and Hijri (Umm al-Qura) dates",
    description:
      "Convert dates between Gregorian and Hijri using the Umm al-Qura calendar. direction=g2h (default) treats date as Gregorian YYYY-MM-DD; direction=h2g treats it as Hijri YYYY-MM-DD. Returns both calendars with English and Arabic month names and weekday.",
    tag: "Dates",
    methods: ["GET", "POST"],
    params: {
      date: str("Date in YYYY-MM-DD format (Gregorian by default, Hijri when direction=h2g)", { pattern: "^\\d{4}-\\d{2}-\\d{2}$", example: "2026-12-26" }),
      direction: en("g2h Gregorian to Hijri (default) or h2g Hijri to Gregorian", ["g2h", "h2g"], "g2h"),
    },
    required: ["date"],
    exampleInput: { date: "2026-12-26", direction: "g2h" },
    exampleOutput: {"calendar":"islamic-umalqura","input":"2026-12-26","gregorian":{"date":"2026-12-26","year":2026,"month":12,"day":26,"monthNameEn":"December","monthNameAr":"ديسمبر"},"hijri":{"date":"1448-07-17","year":1448,"month":7,"day":17,"monthNameEn":"Rajab","monthNameAr":"رجب"},"weekday":{"index":6,"en":"Saturday","ar":"السبت"},"unixDays":20813},
    outputSchema: obj(
      {
        calendar: { type: "string", const: "islamic-umalqura" },
        input: { type: "string" },
        gregorian: obj(
          { date: { type: "string" }, year: { type: "integer" }, month: { type: "integer" }, day: { type: "integer" }, monthNameEn: { type: "string" }, monthNameAr: { type: "string" } },
          ["date", "year", "month", "day", "monthNameEn", "monthNameAr"],
        ),
        hijri: obj(
          { date: { type: "string" }, year: { type: "integer" }, month: { type: "integer" }, day: { type: "integer" }, monthNameEn: { type: "string" }, monthNameAr: { type: "string" } },
          ["date", "year", "month", "day", "monthNameEn", "monthNameAr"],
        ),
        weekday: obj({ index: { type: "integer" }, en: { type: "string" }, ar: { type: "string" } }, ["index", "en", "ar"]),
        unixDays: { type: "integer" },
      },
      ["calendar", "input", "gregorian", "hijri", "weekday", "unixDays"],
    ),
    run: async (input) => {
      const date = getString(input, "date", { max: 32 });
      const direction = getEnum(input, "direction", ["g2h", "h2g"] as const, "g2h");
      try {
        return (direction === "g2h" ? gregorianToHijri(date) : hijriToGregorian(date)) as unknown as Record<string, unknown>;
      } catch (e) {
        if (e instanceof DateInputError) throw new InputError(e.code, e.message);
        throw e;
      }
    },
  },
  {
    slug: "validate_iban",
    path: "/v1/mena/iban-validate",
    price: "$0.005",
    priceAmount: "0.005",
    title: "Validate MENA IBAN",
    description:
      "Validate an IBAN from Arab countries and Turkey: strips spaces, checks country registry length (SA, AE, QA, KW, BH, OM, JO, EG, IQ, PS, LB, LY, MA, TN, DZ, SD, MR, YE, TR), verifies the mod-97 checksum, and returns formatted IBAN, country, check digits and bank code where defined.",
    tag: "MENA data",
    methods: ["GET", "POST"],
    params: {
      iban: str("IBAN to validate (spaces and hyphens allowed), e.g. SA0380000000608010167519", { minLength: 10, maxLength: 42, example: "SA0380000000608010167519" }),
    },
    required: ["iban"],
    exampleInput: { iban: "SA03 8000 0000 6080 1016 7519" },
    exampleOutput: {"valid":true,"input":"SA03 8000 0000 6080 1016 7519","normalized":"SA0380000000608010167519","formatted":"SA03 8000 0000 6080 1016 7519","country":"SA","countryName":"Saudi Arabia","length":24,"expectedLength":24,"checkDigits":"03","bban":"80000000608010167519","bankCode":"80","supportedRegistry":true,"errors":[]},
    outputSchema: obj(
      {
        valid: { type: "boolean" },
        input: { type: "string" },
        normalized: { type: "string" },
        formatted: { type: "string" },
        country: { type: ["string", "null"] },
        countryName: { type: ["string", "null"] },
        length: { type: "integer" },
        expectedLength: { type: ["integer", "null"] },
        checkDigits: { type: ["string", "null"] },
        bban: { type: ["string", "null"] },
        bankCode: { type: ["string", "null"] },
        supportedRegistry: { type: "boolean" },
        errors: { type: "array", items: { type: "string" } },
      },
      ["valid", "normalized", "formatted", "country", "length", "errors"],
    ),
    run: async (input) => {
      const iban = getString(input, "iban", { min: 10, max: 42 });
      return validateIban(iban) as unknown as Record<string, unknown>;
    },
  },
  {
    slug: "parse_mena_phone",
    path: "/v1/mena/phone-parse",
    price: "$0.005",
    priceAmount: "0.005",
    title: "Parse and validate MENA phone numbers",
    description:
      "Parse a phone number with libphonenumber metadata: validates it, detects country, and returns E.164, international and national formats plus line type (mobile/fixed_line). Uses region (default SA) for national numbers without a country code.",
    tag: "MENA data",
    methods: ["GET", "POST"],
    params: {
      phone: str("Phone number to parse, e.g. 0501234567 or +966501234567", { minLength: 6, maxLength: 32, example: "0501234567" }),
      region: en("Default ISO region for national numbers (default SA)", ["SA", "AE", "QA", "KW", "BH", "OM", "JO", "EG", "IQ", "PS", "LB", "LY", "MA", "TN", "DZ", "SD", "MR", "YE", "TR", "US", "GB"], "SA"),
    },
    required: ["phone"],
    exampleInput: { phone: "0501234567", region: "SA" },
    exampleOutput: {"input":"0501234567","valid":true,"possible":true,"country":"SA","countryName":"Saudi Arabia","callingCode":"966","nationalNumber":"501234567","e164":"+966501234567","international":"+966 50 123 4567","national":"050 123 4567","type":"mobile","defaultRegionUsed":"SA"},
    outputSchema: obj(
      {
        input: { type: "string" },
        valid: { type: "boolean" },
        possible: { type: "boolean" },
        country: { type: ["string", "null"] },
        countryName: { type: ["string", "null"] },
        callingCode: { type: ["string", "null"] },
        nationalNumber: { type: ["string", "null"] },
        e164: { type: ["string", "null"] },
        international: { type: ["string", "null"] },
        national: { type: ["string", "null"] },
        type: { type: ["string", "null"] },
        defaultRegionUsed: { type: "string" },
      },
      ["input", "valid", "e164", "country", "type"],
    ),
    run: async (input) => {
      const phone = getString(input, "phone", { min: 6, max: 32 });
      const region = getEnum(input, "region", ["SA", "AE", "QA", "KW", "BH", "OM", "JO", "EG", "IQ", "PS", "LB", "LY", "MA", "TN", "DZ", "SD", "MR", "YE", "TR", "US", "GB"] as const, "SA");
      return parsePhone(phone, region) as unknown as Record<string, unknown>;
    },
  },
  {
    slug: "extract_mena_entities",
    path: "/v1/mena/extract",
    price: "$0.02",
    priceAmount: "0.02",
    title: "Extract MENA entities from free text",
    description:
      "Extract structured entities from Arabic or English text in one call: validated IBANs, phone numbers, emails, Gregorian dates, Hijri dates (converted to Gregorian), and currency amounts (SAR, AED, QAR, KWD, BHD, OMR, JOD, EGP, USD, EUR, GBP incl. Arabic-Indic digits). Use to structure invoices, CVs, receipts, chats or WhatsApp messages.",
    tag: "MENA data",
    methods: ["GET", "POST"],
    params: {
      text: str("Arabic or English free text to scan, 1-20000 characters", { minLength: 1, maxLength: MAX_TEXT }),
      region: en("Default ISO region for national phone numbers (default SA)", ["SA", "AE", "QA", "KW", "BH", "OM", "JO", "EG", "IQ", "PS", "LB", "LY", "MA", "TN", "DZ", "SD", "MR", "YE", "TR", "US", "GB"], "SA"),
    },
    required: ["text"],
    exampleInput: { text: "للتواصل: +966 50 123 4567 أو sales@example.com. حوّل 1,250.50 ريال إلى IBAN SA0380000000608010167519 قبل 2026-12-26 (17 رجب 1448هـ)." },
    exampleOutput: {"textLength":132,"script":"mixed","emails":["sales@example.com"],"ibans":[{"raw":"SA0380000000608010167519","normalized":"SA0380000000608010167519","valid":true,"country":"SA","formatted":"SA03 8000 0000 6080 1016 7519"}],"phones":[{"raw":"+966 50 123 4567","e164":"+966501234567","international":"+966 50 123 4567","country":"SA","valid":true,"type":"mobile"}],"dates":[{"raw":"2026-12-26","iso":"2026-12-26","calendar":"gregorian"}],"hijriDates":[{"raw":"17 رجب 1448هـ","hijri":"1448-07-17","gregorian":"2026-12-26","valid":true}],"amounts":[{"raw":"1,250.50 ريال","amount":1250.5,"currency":"SAR"}],"counts":{"emails":1,"ibans":1,"validIbans":1,"phones":1,"dates":1,"hijriDates":1,"amounts":1}},
    outputSchema: obj(
      {
        textLength: { type: "integer" },
        script: { type: "string", enum: SCRIPT },
        emails: { type: "array", items: { type: "string" } },
        ibans: {
          type: "array",
          items: obj({ raw: { type: "string" }, normalized: { type: "string" }, valid: { type: "boolean" }, country: { type: ["string", "null"] }, formatted: { type: "string" } }, ["raw", "normalized", "valid", "country"]),
        },
        phones: {
          type: "array",
          items: obj({ raw: { type: "string" }, e164: { type: "string" }, international: { type: "string" }, country: { type: ["string", "null"] }, valid: { type: "boolean" }, type: { type: ["string", "null"] } }, ["raw", "e164", "international", "valid"]),
        },
        dates: { type: "array", items: obj({ raw: { type: "string" }, iso: { type: "string" }, calendar: { type: "string" } }, ["raw", "iso"]) },
        hijriDates: { type: "array", items: obj({ raw: { type: "string" }, hijri: { type: "string" }, gregorian: { type: ["string", "null"] }, valid: { type: "boolean" } }, ["raw", "hijri", "gregorian", "valid"]) },
        amounts: { type: "array", items: obj({ raw: { type: "string" }, amount: { type: ["number", "null"] }, currency: { type: ["string", "null"] } }, ["raw", "amount", "currency"]) },
        counts: obj(
          { emails: { type: "integer" }, ibans: { type: "integer" }, validIbans: { type: "integer" }, phones: { type: "integer" }, dates: { type: "integer" }, hijriDates: { type: "integer" }, amounts: { type: "integer" } },
          ["emails", "ibans", "validIbans", "phones", "dates", "hijriDates", "amounts"],
        ),
      },
      ["textLength", "script", "emails", "ibans", "phones", "dates", "hijriDates", "amounts", "counts"],
    ),
    run: async (input) => {
      const text = getString(input, "text");
      const region = getEnum(input, "region", ["SA", "AE", "QA", "KW", "BH", "OM", "JO", "EG", "IQ", "PS", "LB", "LY", "MA", "TN", "DZ", "SD", "MR", "YE", "TR", "US", "GB"] as const, "SA");
      const entities = extractEntities(text, region);
      return { textLength: text.length, script: detectScript(text).script, ...entities } as unknown as Record<string, unknown>;
    },
  },
];

export function inputSchemaFor(op: OpSpec): JsonSchema {
  return {
    type: "object",
    properties: op.params,
    required: op.required,
  };
}

export const SERVICE = {
  name: "Sanad MENA Toolkit",
  description: "Pay-per-call Arabic, Hijri date and MENA data utilities for AI agents. USDC on Base via x402, no API keys.",
  version: "1.0.0",
  contactEmail: "gamalmado3@gmail.com",
  tags: ["arabic", "mena", "hijri", "iban", "phone"],
};
