// Run the standalone Edge handlers with synthetic responses and no network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const key = "00000000-0000-4000-8000-000000000001";
for (const name of ["coach", "extract-document"]) {
  const source = readFileSync(`supabase/functions/${name}/index.ts`, "utf8");
  const coach = name === "coach";
  const body = { consent: true, idempotencyKey: key, ...(coach
    ? { numbers: { current_income_yen: 1234567 }, words: { scene: "synthetic-text" } }
    : { kind: "resume", mimeType: "application/pdf", dataBase64: "c3ludGhldGlj" }) };

  async function check(status, final, {
    patch, expectedCalls, result = "reserved", allowed = true, output = {}, upstream = 200, malformed = false,
  } = {}) {
    const logs = [], states = [];
    let reservations = 0, calls = 0, handle;
    const fetch = async (url, init) => {
      if (url.endsWith("/auth/v1/user")) return Response.json({ id: key, email: "fixture@example.invalid" });
      if (url.endsWith("/is_allowlisted")) return Response.json(allowed);
      if (url.endsWith("/reserve_ai_usage_v2")) {
        reservations++;
        assert.equal(JSON.parse(init.body).p_key, key);
        return Response.json({ result, id: key });
      }
      if (url.endsWith("/finalize_ai_usage")) {
        states.push(JSON.parse(init.body).p_status);
        return Response.json(true);
      }
      calls++;
      if (upstream !== 200)
        return Response.json({ error: { status: "external", message: JSON.stringify(body) } }, { status: upstream });
      const parts = malformed ? [null] : [{ text: JSON.stringify(output) }];
      return Response.json({ candidates: [{ content: { parts } }] });
    };
    runInNewContext(ts.transpile(source, { target: ts.ScriptTarget.ES2022 }), {
      Deno: { env: { get: () => "synthetic" }, serve: fn => { handle = fn; } },
      fetch, Response, AbortSignal,
      console: new Proxy({}, { get: () => (...args) => logs.push(args) }),
    });
    const response = await handle(new Request("https://example.invalid", {
      method: "POST", headers: { Authorization: "Bearer synthetic" },
      body: JSON.stringify({ ...body, ...patch }),
    }));
    assert.equal(response.status, status, name + " " + JSON.stringify(await response.clone().json()));
    assert.deepEqual(states, final ? [final] : []);
    assert.equal(reservations, final || result !== "reserved" ? 1 : 0);
    assert.equal(calls, expectedCalls ?? (final ? 1 : 0));
    assert.deepEqual(logs, upstream === 200 ? [] : [[coach ? "gemini coach failed" : "gemini extract failed", upstream]]);
    if (status >= 400) assert.match((await response.json()).error, /[ぁ-ん一-龠]/);
  }
  await check(400, null, { patch: { idempotencyKey: undefined } });
  await check(400, null, { patch: { idempotencyKey: "invalid" } });
  await check(403, null, { allowed: false });
  await check(503, null, { allowed: null });
  for (const result of ["limit", "rate", "busy", "existing_reserved", "existing_completed", "existing_failed", "existing_expired"])
    await check(["limit", "rate"].includes(result) ? 429 : 409, null, { result });
  await check(502, "failed", { upstream: 400 });
  await check(502, "failed", { malformed: true });
  await check(502, "failed");
  if (coach) {
    await check(200, "failed", { output: { mirror: "999円" }, expectedCalls: 2 });
    await check(200, "completed", { output: { mirror: "合成の返事" } });
  } else {
    await check(502, "failed", { output: { unreadable_notes: ["読めません"], careers: [{ confidence: "low" }] } });
    await check(502, "failed", { patch: { kind: "payslip" }, output: { gross_yen: -1 } });
    await check(200, "completed", { output: { careers: [{ title: "合成の役職" }] } });
    await check(200, "completed", { patch: { kind: "payslip" }, output: { tax_yen: 0 } });
    await check(200, "completed", { patch: { kind: "withholding" }, output: { year: 2025 } });
  }
}
console.log("Synthetic Edge checks passed");
