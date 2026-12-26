import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeText, searchKey, slugify, fixKeyboardLayout, detectScript, transliterateArabic } from "../src/lib/arabic.ts";
import { gregorianToHijri, hijriToGregorian, DateInputError } from "../src/lib/hijri.ts";
import { validateIban, parsePhone, extractEntities, IBAN_COUNTRIES } from "../src/lib/mena.ts";
import { OPS } from "../src/ops.ts";
import { createApp } from "../src/app.ts";

test("normalizeText: default options strip diacritics/tatweel, unify alef/yaa, convert digits, collapse spaces", () => {
  const { normalized, stats } = normalizeText("  العَرَبِيَّةُ ٢٠٢٦  ");
  assert.equal(normalized, "العربية 2026");
  assert.equal(stats.removedDiacritics, 6);
  assert.equal(stats.digitsConverted, 4);
  assert.equal(stats.changed, true);
  assert.equal(stats.script, "arabic");
  assert.equal(stats.tokens, 2);
});

test("normalizeText: keeps digits when digits=keep and preserves ta marbuta by default", () => {
  const { normalized } = normalizeText("مدرسة ١٢٣", { digits: "keep", collapseWhitespace: false });
  assert.equal(normalized, "مدرسة ١٢٣");
  const un = normalizeText("مدرسة", { unifyTaMarbuta: true });
  assert.equal(un.normalized, "مدرسه");
});

test("normalizeText: unifyHamza and unifyYaa options", () => {
  assert.equal(normalizeText("مُؤَسَّسَة", { unifyHamza: true }).normalized, "موسسه".replace("ه", "ة"));
  assert.equal(normalizeText("على", { unifyYaa: true }).normalized, "علي");
  assert.equal(normalizeText("على", { unifyYaa: false }).normalized, "على");
});

test("normalizeText: removes zero-width and bidi control characters", () => {
  const { normalized, stats } = normalizeText("سـلام\u200f\u200b علي\u200eكم");
  assert.equal(normalized, "سلام عليكم");
  assert.ok(stats.removedZeroWidth >= 3);
});

test("searchKey: aggressive unification", () => {
  assert.equal(searchKey("  المُؤَسَّسَةُ الكُبْرَى  "), "الموسسه الكبري");
});

test("detectScript", () => {
  assert.equal(detectScript("مرحبا").script, "arabic");
  assert.equal(detectScript("hello").script, "latin");
  assert.equal(detectScript("مرحبا hello 123").script, "mixed");
  assert.equal(detectScript("12345").script, "none");
});

test("transliterate + slugify", () => {
  assert.equal(slugify("الرياض 2026").slug, "alryad-2026");
  assert.equal(transliterateArabic("لا إله إلا الله"), "la alh ala allh");
  assert.equal(transliterateArabic("العَرَبِيَّةُ"), "alarbya");
  assert.equal(slugify("  مرحبا   بالعالم!  ", { separator: "_" }).slug, "mrhba_balaalm");
  assert.ok(slugify("كلمة ".repeat(60), { maxLength: 20 }).slug.length <= 20);
});

test("keyboard layout fix: ar2en auto and en2ar explicit", () => {
  const a = fixKeyboardLayout("اثممخ");
  assert.equal(a.fixed, "hello");
  assert.equal(a.direction, "ar2en");
  assert.equal(a.mappedChars, 5);
  const b = fixKeyboardLayout("hello", "en2ar");
  assert.equal(b.fixed, "اثممخ");
  assert.equal(b.direction, "en2ar");
  const c = fixKeyboardLayout("hello");
  assert.equal(c.direction, "none");
  assert.equal(c.fixed, "hello");
});

test("hijri: 2026-12-26 is 17 Rajab 1448 AH (Umm al-Qura)", () => {
  const r = gregorianToHijri("2026-12-26");
  assert.equal(r.hijri.date, "1448-07-17");
  assert.equal(r.hijri.monthNameEn, "Rajab");
  assert.equal(r.hijri.monthNameAr, "رجب");
  assert.equal(r.weekday.en, "Saturday");
  assert.equal(r.weekday.ar, "السبت");
});

test("hijri: reverse conversion round-trips across years", () => {
  for (const d of ["2024-02-29", "2025-03-01", "2026-12-26", "2027-01-01", "2030-06-15", "2000-01-01"]) {
    const h = gregorianToHijri(d);
    const back = hijriToGregorian(h.hijri.date);
    assert.equal(back.gregorian.date, d, `roundtrip failed for ${d}`);
  }
});

test("hijri: rejects impossible dates", () => {
  assert.throws(() => gregorianToHijri("2026-02-30"), (e: unknown) => e instanceof DateInputError && e.code === "invalid_date");
  assert.throws(() => gregorianToHijri("26-12-2026"), (e: unknown) => e instanceof DateInputError && e.code === "invalid_format");
  assert.throws(() => hijriToGregorian("1448-13-01"), (e: unknown) => e instanceof DateInputError && e.code === "invalid_date");
  assert.throws(() => hijriToGregorian("1448-07-40"), (e: unknown) => e instanceof DateInputError && e.code === "invalid_date");
});

test("IBAN: all registry examples validate, and tampering is detected", () => {
  let count = 0;
  for (const [cc, meta] of Object.entries(IBAN_COUNTRIES)) {
    if (!meta.example) continue;
    const r = validateIban(meta.example);
    assert.equal(r.valid, true, `${cc} example should be valid: ${JSON.stringify(r.errors)}`);
    assert.equal(r.country, cc);
    count++;
    // change the last digit -> checksum should fail
    const last = meta.example.slice(-1);
    const bad = meta.example.slice(0, -1) + (last === "0" ? "1" : "0");
    const rb = validateIban(bad);
    assert.equal(rb.valid, false, `${cc} tampered example should fail`);
  }
  assert.ok(count >= 19);
  assert.equal(validateIban("SA0380000000608010167519").valid, true);
  assert.equal(validateIban("SA03 8000 0000 6080 1016 7519").formatted, "SA03 8000 0000 6080 1016 7519");
  assert.equal(validateIban("SA0380000000608010167519").bankCode, "80");
  const wrongLen = validateIban("SA038000000060801016751");
  assert.equal(wrongLen.valid, false);
  assert.ok(wrongLen.errors.some((e) => e.startsWith("wrong_length")));
  const unknown = validateIban("US64SVBKUS6S3300958879");
  assert.equal(unknown.valid, false);
  assert.ok(unknown.errors.includes("unsupported_country"));
});

test("phone parse: SA mobile, AE, international and invalid", () => {
  const sa = parsePhone("0501234567", "SA");
  assert.equal(sa.valid, true);
  assert.equal(sa.e164, "+966501234567");
  assert.equal(sa.country, "SA");
  assert.equal(sa.countryName, "Saudi Arabia");
  assert.equal(sa.type, "mobile");
  const ae = parsePhone("+971 50 123 4567", "SA");
  assert.equal(ae.valid, true);
  assert.equal(ae.e164, "+971501234567");
  assert.equal(ae.country, "AE");
  const bad = parsePhone("12345", "SA");
  assert.equal(bad.valid, false);
});

test("extractEntities: emails, IBAN, phone, dates, Hijri date, amounts", () => {
  const text = "للتواصل: +966 50 123 4567 أو sales@example.com. حوّل 1,250.50 ريال إلى IBAN SA0380000000608010167519 قبل 2026-12-26 (17 رجب 1448هـ). وادفع SAR 99.5 أو ٢٥٠ ر.س";
  const r = extractEntities(text, "SA");
  assert.deepEqual(r.emails, ["sales@example.com"]);
  assert.equal(r.ibans.length, 1);
  assert.equal(r.ibans[0].valid, true);
  assert.equal(r.ibans[0].country, "SA");
  assert.equal(r.phones.length, 1);
  assert.equal(r.phones[0].e164, "+966501234567");
  assert.equal(r.phones[0].valid, true);
  assert.ok(r.dates.some((d) => d.iso === "2026-12-26"));
  assert.equal(r.hijriDates.length, 1);
  assert.equal(r.hijriDates[0].hijri, "1448-07-17");
  assert.equal(r.hijriDates[0].gregorian, "2026-12-26");
  assert.equal(r.hijriDates[0].valid, true);
  const sar = r.amounts.filter((a) => a.currency === "SAR").map((a) => a.amount);
  assert.ok(sar.includes(1250.5), JSON.stringify(r.amounts));
  assert.ok(sar.includes(250), JSON.stringify(r.amounts));
  assert.ok(sar.includes(99.5), JSON.stringify(r.amounts));
  assert.ok(r.amounts.some((a) => a.currency === "USD") === false);
});

test("ops: example outputs are accurate for every operation", async () => {
  for (const op of OPS) {
    const out = await op.run(op.exampleInput);
    assert.deepEqual(out, op.exampleOutput, `exampleOutput mismatch for ${op.slug}`);
  }
});

test("ops: invalid inputs throw 400-class InputError", async () => {
  const op = OPS.find((o) => o.slug === "normalize_arabic")!;
  await assert.rejects(() => op.run({}), /Missing required field 'text'/);
  await assert.rejects(() => op.run({ text: 123 }), /must be a string/);
  await assert.rejects(() => op.run({ text: "x".repeat(20001) }), /exceeds 20000/);
  const hijri = OPS.find((o) => o.slug === "convert_hijri_date")!;
  await assert.rejects(() => hijri.run({ date: "2026-13-01" }), /not a real Gregorian date/);
});

test("app: free endpoints answer 200 and every paid route answers 402 with bazaar metadata", async () => {
  const app = createApp({ baseUrl: "https://example.workers.dev", payTo: "0xDB957b1E1b71549A742B7164E04d6930A097323b", facilitatorUrl: "https://facilitator.payai.network" });
  for (const p of ["/", "/health", "/docs", "/openapi.json", "/.well-known/x402", "/llms.txt", "/icon.svg", "/robots.txt"]) {
    const r = await app.request("https://example.workers.dev" + p);
    assert.equal(r.status, 200, `${p} should be 200`);
  }
  for (const op of OPS) {
    for (const method of op.methods) {
      const r = await app.request("https://example.workers.dev" + op.path, { method, headers: method === "POST" ? { "content-type": "application/json" } : undefined, body: method === "POST" ? "{}" : undefined });
      assert.equal(r.status, 402, `${method} ${op.path} should be 402`);
      const header = r.headers.get("payment-required");
      assert.ok(header, "PAYMENT-REQUIRED header present");
      const decoded = JSON.parse(Buffer.from(header!, "base64").toString("utf8"));
      assert.equal(decoded.x402Version, 2);
      assert.equal(decoded.resource.url, "https://example.workers.dev" + op.path);
      assert.equal(decoded.resource.serviceName, "Sanad MENA Toolkit");
      assert.equal(decoded.accepts[0].network, "eip155:8453");
      assert.equal(decoded.accepts[0].amount, String(Math.round(parseFloat(op.priceAmount) * 1e6)));
      const info = decoded.extensions.bazaar.info;
      assert.equal(info.input.type, "http");
      assert.equal(info.input.method, method);
      assert.equal(info.output.type, "json");
      assert.ok(info.output.example);
    }
  }
});

test("openapi: every paid operation declares x-payment-info and a 402 response", async () => {
  const app = createApp({ baseUrl: "https://example.workers.dev", payTo: "0xDB957b1E1b71549A742B7164E04d6930A097323b", facilitatorUrl: "https://facilitator.payai.network" });
  const spec: any = await (await app.request("https://example.workers.dev/openapi.json")).json();
  assert.equal(spec.openapi, "3.1.0");
  assert.ok(spec.info["x-guidance"]);
  assert.equal(spec.info.contact.email, "gamalmado3@gmail.com");
  for (const op of OPS) {
    for (const method of op.methods) {
      const o = spec.paths[op.path][method.toLowerCase()];
      assert.ok(o, `${method} ${op.path} in openapi`);
      assert.equal(o["x-payment-info"].price.mode, "fixed");
      assert.equal(o["x-payment-info"].price.amount, op.priceAmount);
      assert.deepEqual(o["x-payment-info"].protocols, [{ x402: {} }]);
      assert.ok(o.responses["402"]);
      assert.ok(o.responses["200"].content["application/json"].schema);
      if (method === "POST") assert.ok(o.requestBody.content["application/json"].schema);
      else assert.ok(o.parameters.length >= 1);
    }
  }
});
