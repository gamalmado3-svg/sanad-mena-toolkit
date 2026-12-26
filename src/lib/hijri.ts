/**
 * Hijri (Umm al-Qura) <-> Gregorian conversion using ICU via Intl.DateTimeFormat.
 * Works in Cloudflare Workers (workerd) and Node.js (full ICU). No external calls.
 */

export const HIJRI_MONTHS_EN = [
  "Muharram", "Safar", "Rabi al-Awwal", "Rabi al-Thani", "Jumada al-Ula", "Jumada al-Akhirah",
  "Rajab", "Sha'ban", "Ramadan", "Shawwal", "Dhu al-Qi'dah", "Dhu al-Hijjah",
];
export const HIJRI_MONTHS_AR = [
  "محرم", "صفر", "ربيع الأول", "ربيع الآخر", "جمادى الأولى", "جمادى الآخرة",
  "رجب", "شعبان", "رمضان", "شوال", "ذو القعدة", "ذو الحجة",
];
export const GREGORIAN_MONTHS_EN = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
export const GREGORIAN_MONTHS_AR = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];
export const WEEKDAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const WEEKDAYS_AR = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

const hijriFormatter = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", {
  timeZone: "UTC",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

export class DateInputError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const pad4 = (n: number) => String(n).padStart(4, "0");

export function hijriPartsFromDate(date: Date): { year: number; month: number; day: number } {
  const parts = hijriFormatter.formatToParts(date);
  let year = 0, month = 0, day = 0;
  for (const p of parts) {
    if (p.type === "year") year = parseInt(p.value.replace(/[^\d]/g, ""), 10);
    else if (p.type === "month") month = parseInt(p.value.replace(/[^\d]/g, ""), 10);
    else if (p.type === "day") day = parseInt(p.value.replace(/[^\d]/g, ""), 10);
  }
  return { year, month, day };
}

/** Strict YYYY-MM-DD parser -> UTC Date at midnight; throws DateInputError on invalid calendar dates. */
export function parseIsoDate(input: string, label = "date"): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
  if (!m) throw new DateInputError("invalid_format", `${label} must be YYYY-MM-DD`);
  const y = +m[1], mo = +m[2], d = +m[3];
  if (y < 622 || y > 2200) throw new DateInputError("out_of_range", `${label} year must be between 622 and 2200`);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throw new DateInputError("invalid_date", `${label} is not a real Gregorian date`);
  }
  return dt;
}

export interface HijriResult {
  calendar: "islamic-umalqura";
  input: string;
  gregorian: { date: string; year: number; month: number; day: number; monthNameEn: string; monthNameAr: string };
  hijri: { date: string; year: number; month: number; day: number; monthNameEn: string; monthNameAr: string };
  weekday: { index: number; en: string; ar: string };
  unixDays: number;
}

export function gregorianToHijri(dateInput: string): HijriResult {
  const dt = parseIsoDate(dateInput, "date");
  const h = hijriPartsFromDate(dt);
  const gy = dt.getUTCFullYear(), gm = dt.getUTCMonth() + 1, gd = dt.getUTCDate();
  const wd = dt.getUTCDay();
  const unixDays = Math.floor(dt.getTime() / 86400000);
  return {
    calendar: "islamic-umalqura",
    input: dateInput.trim(),
    gregorian: { date: `${pad4(gy)}-${pad2(gm)}-${pad2(gd)}`, year: gy, month: gm, day: gd, monthNameEn: GREGORIAN_MONTHS_EN[gm - 1], monthNameAr: GREGORIAN_MONTHS_AR[gm - 1] },
    hijri: { date: `${pad4(h.year)}-${pad2(h.month)}-${pad2(h.day)}`, year: h.year, month: h.month, day: h.day, monthNameEn: HIJRI_MONTHS_EN[h.month - 1] || "", monthNameAr: HIJRI_MONTHS_AR[h.month - 1] || "" },
    weekday: { index: wd, en: WEEKDAYS_EN[wd], ar: WEEKDAYS_AR[wd] },
    unixDays,
  };
}

/** Hijri (Umm al-Qura) YYYY-MM-DD -> Gregorian result. Scans a +/- 6 day window around the arithmetic estimate. */
export function hijriToGregorian(hijriInput: string): HijriResult {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(hijriInput.trim());
  if (!m) throw new DateInputError("invalid_format", "hijri date must be YYYY-MM-DD");
  const y = +m[1], mo = +m[2], d = +m[3];
  if (y < 1300 || y > 1600) throw new DateInputError("out_of_range", "hijri year must be between 1300 and 1600");
  if (mo < 1 || mo > 12) throw new DateInputError("invalid_date", "hijri month must be 1-12");
  if (d < 1 || d > 30) throw new DateInputError("invalid_date", "hijri day must be 1-30");
  // Arithmetic estimate (tabular Islamic calendar can drift ~10+ days from Umm al-Qura) then exact ICU lookup.
  const estDays = (y - 1) * 354.367 + (mo - 1) * 29.5306 + (d - 1);
  const center = Math.round(estDays - 492148) * 86400000; // 1948440 (1 Muharram 1 AH, Julian) - 2440588 (unix epoch)
  for (let off = -45; off <= 45; off++) {
    const dt = new Date(center + off * 86400000);
    const h = hijriPartsFromDate(dt);
    if (h.year === y && h.month === mo && h.day === d) {
      const gy = dt.getUTCFullYear(), gm = dt.getUTCMonth() + 1, gd = dt.getUTCDate();
      const wd = dt.getUTCDay();
      return {
        calendar: "islamic-umalqura",
        input: hijriInput.trim(),
        gregorian: { date: `${pad4(gy)}-${pad2(gm)}-${pad2(gd)}`, year: gy, month: gm, day: gd, monthNameEn: GREGORIAN_MONTHS_EN[gm - 1], monthNameAr: GREGORIAN_MONTHS_AR[gm - 1] },
        hijri: { date: `${pad4(y)}-${pad2(mo)}-${pad2(d)}`, year: y, month: mo, day: d, monthNameEn: HIJRI_MONTHS_EN[mo - 1], monthNameAr: HIJRI_MONTHS_AR[mo - 1] },
        weekday: { index: wd, en: WEEKDAYS_EN[wd], ar: WEEKDAYS_AR[wd] },
        unixDays: Math.floor(dt.getTime() / 86400000),
      };
    }
  }
  throw new DateInputError("invalid_hijri_date", "date does not exist in the Umm al-Qura calendar (e.g. day 30 of a 29-day month)");
}
