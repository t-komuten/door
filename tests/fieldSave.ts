import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  FieldSaver,
  buildChange,
  canClose,
  classify,
  conflicts,
  controls,
  definitionValid,
  draftOf,
  inputError,
  numberEdit,
  parseSlot,
  reconcile,
  sheetState,
  toggle,
  type Draft,
} from "../src/lib/fieldSave";
import { type Definition, type Field } from "../src/lib/fieldDisplay";
import { NUMBER_SPECS } from "../src/lib/format";
import { normalizeSnapshot, type Snapshot } from "../src/lib/userData";
import { SESSION_EXPIRED } from "../src/lib/submission";
const ok = (data: unknown) => ({ data, error: null });
function snapshot(version?: number): Snapshot {
  const x = normalizeSnapshot("u", {
    profile: ok(version ? { user_id: "u", version, age: 39 } : null),
    plan: ok(version ? { user_id: "u", version: version + 1, id: "p", assumptions: {} } : null),
    fieldStates: ok([]),
  });
  if (!x.ok) throw Error();
  return x.data;
}
const f = snapshot().read.fields;
const d: Definition = {
  key: "housing",
  kind: "wish",
  title: "家",
  description: "",
  spec: NUMBER_SPECS.assetsYen,
  unknown: true,
  undecided: true,
  remove: true,
  words: true,
  calculated: true,
  ranges: [{ yen: 10000, label: "例" }],
};
const h = {
  ...f.housing,
  codes: ["buy"],
  source: "row",
  state: "confirmed",
  budgetYen: 10000,
  timing: "within_3y",
  rentUntilPurchaseMonthlyYen: 20,
  ownWords: "庭",
} as const;
const x = draftOf(h);
const build = (p: Partial<Draft>) => buildChange(d, h, { ...x, ...p });
assert.equal(build({ codes: ["rent", "buy"] }), null);
assert.equal(build({ state: "unknown" }), null);
assert.equal(build({ state: "unknown", codes: [] })?.own_words, "庭");
assert.equal(build({ state: "unset", codes: [] })?.own_words, null);
assert.equal(build({ state: "undecided", codes: [] })?.value, undefined);
assert.equal(build({ codes: ["not_buy"] })?.value, undefined);
assert.equal(build({ words: " ".repeat(5) }), null);
assert.equal(build({ words: "あ".repeat(501) }), null);
assert.equal(build({ codes: [] })?.state, "confirmed");
assert.equal(build({ codes: [], words: "" }), null);
assert.deepEqual(build(numberEdit(x, "main", "0"))?.value, {
  budget_yen: 0,
  timing_code: "within_3y",
  monthly_rent_yen: null,
  current_home_monthly_yen: null,
  rent_until_purchase_yen: 20,
});
assert.deepEqual(build({ codes: ["rent"] })?.value, {
  budget_yen: null,
  timing_code: null,
  monthly_rent_yen: null,
  current_home_monthly_yen: null,
  rent_until_purchase_yen: null,
});
const stay = toggle(d, x, "stay_current");
assert.equal(build(stay)?.value, undefined);
for (const n of [null, 0, 20])
  assert.deepEqual(build(numberEdit(stay, "current", n === null ? null : String(n)))?.value, {
    current_home_monthly_yen: n,
  });
assert.ok(!sheetState(d, h, stay).notes.join("").includes("計算には入りません"));
const later = numberEdit(x, "main", null);
assert.ok(sheetState(d, h, later).notes.join("").includes("前の金額は消えます"));
assert.ok(
  sheetState(d, { ...h, legacyNote: "旧" }, { ...x, state: "unset", codes: [] })
    .notes.join("")
    .includes("以前の一言"),
);
assert.equal(build(numberEdit(x, "main", "")), null);
assert.equal(build({ ...later, timing: "timing_undecided" })?.origin, "direct");
const range = numberEdit({ ...x, timing: null }, "main", "1万円", 10000);
assert.equal(build(range)?.origin, "range");
assert.equal(build(numberEdit(range, "until", "0"))?.origin, "direct");
assert.equal(sheetState(d, h, x).change, null);
for (const key of ["age", "family", "monthly_living", "scene", "region", "work_style"] as const)
  assert.ok(
    !definitionValid({
      ...d,
      key,
      kind: key === "scene" ? "text" : key === "age" || key === "monthly_living" ? "number" : "choice",
      unknown: false,
      words: false,
    }),
  );
assert.ok(!definitionValid({ ...d, options: [{ code: "fake", label: "例" }] }));
assert.equal(
  buildChange({ ...d, key: "wish_car" }, f.wish_car, { ...x, codes: ["maintain", "replace"] }),
  null,
);
const age = { ...d, key: "age", kind: "number", undecided: false, unknown: false } as const;
const old = { ...f.age, state: "legacy", value: 99, source: "legacy" } as const;
assert.equal(draftOf(old).raw.main, "99");
assert.equal(sheetState(age, old, draftOf(old)).change, null);
for (const state of ["legacy", "auto", "unconfirmed", "confirmed"] as const) {
  const field = { ...old, value: 42, state };
  assert.equal(!!sheetState(age, field, draftOf(field)).change, state !== "confirmed");
}
const invalid = parseSlot(age, draftOf(old), "main");
assert.ok(!invalid.error.includes("そのまま"));
assert.equal(inputError(invalid.error, false, false), "");
assert.ok(inputError(invalid.error, true, false) && inputError(invalid.error, false, true));
assert.ok(parseSlot(age, draftOf(old), "main", true).error.includes("そのまま"));
assert.ok(!canClose(true, false, true) && !canClose(true, true, false) && canClose(true, true, true));
const living = {
  ...f.monthly_living,
  state: "legacy",
  value: 500,
  marks: ["living_housing_unconfirmed"],
} as const;
const l = { ...age, key: "monthly_living" } as const;
const ld = draftOf(living);
assert.equal(sheetState(l, living, ld).change, null);
assert.ok(sheetState(l, living, { ...ld, living: "out" }).change);
assert.equal(sheetState(l, living, { ...ld, living: "in" }).change, null);
assert.ok(sheetState(l, living, numberEdit({ ...ld, living: "in" }, "main", "400")).change);
const sql = readFileSync("supabase/migrations/0010_stay_current_housing_cost.sql", "utf8");
const error = (message: string) => ({ data: null, error: { message } });
for (const m of conflicts) {
  assert.ok(sql.includes("'" + m + "'"));
  assert.equal(classify(error(m)).kind, "conflict");
}
assert.equal(classify(error("ログインが必要です")).kind, "expired");
assert.equal(classify(error("internal Error")).kind, "unknown");
assert.deepEqual(classify(error("入力が不正です")), { kind: "rejected", message: "入力が不正です。" });
const success = ok({ field_version: 1, profile_version: null, plan_version: null });
for (const data of [
  null,
  {},
  [],
  { field_version: 0, profile_version: null, plan_version: null },
  { field_version: 1, profile_version: "2", plan_version: null },
])
  assert.equal(classify(ok(data)).kind, "unknown");
const args = {
  p_field_key: "housing",
  p_change: build(stay)!,
  p_expected_field_version: null,
  p_expected_profile_version: null,
  p_expected_plan_version: null,
} as const;
const latest = { ...h, codes: ["stay_current"], currentHomeMonthlyYen: 123, version: 1 } as const;
assert.equal(reconcile(args, h), "unchanged");
assert.equal(reconcile(args, latest), "same");
assert.equal(reconcile({ ...args, p_change: build(numberEdit(stay, "current", null))! }, latest), "compare");
assert.equal(
  reconcile({ ...args, p_change: build({ codes: ["not_buy"] })! }, { ...latest, codes: ["not_buy"] }),
  "same",
);
for (const kind of [
  "clean",
  "dirty",
  "saving",
  "saved",
  "before",
  "unknown",
  "conflict",
  "expired",
  "loading",
  "loadFailed",
  "savedLoadFailed",
  "compare",
  "same",
  "unchanged",
  "stale",
] as const) {
  const c = controls({ kind }, "項目", true);
  assert.equal(c.edit, ["clean", "dirty", "before", "unchanged"].includes(kind));
  assert.equal(c.reload, ["conflict", "unknown", "loadFailed", "savedLoadFailed"].includes(kind));
  assert.equal(c.cancel, !["saving", "loading", "saved", "same", "stale", "savedLoadFailed"].includes(kind));
}
const sources = [
  "lib/fieldSave.ts",
  "lib/fieldDisplay.ts",
  "components/FieldEditSheet.tsx",
  "components/FieldStatus.tsx",
]
  .map((n) => readFileSync("src/" + n, "utf8"))
  .join("");
assert.ok(
  !/\.(insert|update|delete|upsert)\(|save_own_plan|field_candidate|functions\.invoke|localStorage/.test(
    sources.replace("this.busy.delete(key)", ""),
  ),
);
assert.ok(!/FieldEditSheet|FieldStatus/.test(readFileSync("src/App.tsx", "utf8")));
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function rpcTests() {
  let calls = 0,
    published = 0;
  const io: ConstructorParameters<typeof FieldSaver>[1] = {
    submit: async (send) => send(),
    rpc: async (name, a) => {
      assert.equal(name, "apply_field_change");
      assert.equal("user_id" in a, false);
      calls++;
      return success;
    },
    current: () => true,
    reload: async () => snapshot(5),
    publish: () => {
      published++;
    },
  };
  const save = (over: Partial<typeof io>) =>
    new FieldSaver(snapshot(), { ...io, ...over }).save("housing", args.p_change);
  assert.equal(
    (
      await save({
        submit: async () => {
          throw Error(SESSION_EXPIRED);
        },
      })
    ).kind,
    "expired",
  );
  assert.equal(
    (
      await save({
        submit: async () => {
          throw Error();
        },
      })
    ).kind,
    "before",
  );
  assert.equal(
    (
      await save({
        timeout: 3,
        submit: async (send) => {
          await wait(20);
          return send();
        },
      })
    ).kind,
    "before",
  );
  await wait(30);
  assert.equal(calls, 0);
  assert.equal(
    (
      await save({
        timeout: 3,
        rpc: async () => {
          await wait(20);
          return success;
        },
      })
    ).kind,
    "unknown",
  );
  await wait(30);
  assert.equal(published, 0);
  assert.equal(
    (
      await save({
        rpc: async () => {
          throw Error();
        },
      })
    ).kind,
    "unknown",
  );
  let live = true;
  assert.equal(
    (
      await save({
        current: () => live,
        rpc: async () => {
          live = false;
          return success;
        },
      })
    ).kind,
    "stale",
  );
  const failed = new FieldSaver(snapshot(), {
    ...io,
    timeout: 3,
    reload: async () => {
      await wait(20);
      return snapshot(2);
    },
  });
  assert.equal((await failed.save("housing", args.p_change)).kind, "savedLoadFailed");
  assert.equal((await failed.save("housing", args.p_change)).kind, "savedLoadFailed");
  assert.equal(failed.snapshot.plan, null);
  assert.equal(calls, 1);
  const conflict = new FieldSaver(snapshot(), {
    ...io,
    rpc: async (_, a) => {
      calls++;
      assert.deepEqual(a, args);
      return error(conflicts[0]);
    },
  });
  assert.equal((await conflict.save("housing", args.p_change)).kind, "conflict");
  assert.equal((await conflict.refresh()).kind, "compare");
  assert.equal(calls, 2);
  const order: unknown[] = [];
  const initial = snapshot(3);
  initial.read.fields.housing.version = 2;
  const client = new FieldSaver(initial, {
    ...io,
    rpc: async (_, a) => {
      order.push([
        a.p_field_key,
        a.p_expected_field_version,
        a.p_expected_plan_version,
        a.p_expected_profile_version,
      ]);
      await wait(5);
      return success;
    },
  });
  const a = client.save("housing", args.p_change);
  const b = client.save("age", { state: "confirmed", origin: "direct", value: { age: 45 } });
  assert.equal((await client.save("housing", args.p_change)).kind, "stale");
  await Promise.all([a, b]);
  assert.deepEqual(order, [
    ["housing", 2, 4, 3],
    ["age", null, 6, 5],
  ]);
  console.log("fieldSave passed");
}
rpcTests().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

for (const key of [
  "housing",
  "wish_travel",
  "wish_car",
  "wish_education",
  "wish_oldage",
  "wish_big",
] as const) {
  const field = f[key],
    draft = numberEdit({ ...draftOf(field), words: "私の言葉" }, "main", "1万円");
  const result = sheetState({ ...d, key }, field, draft);
  assert.deepEqual(result.change?.choice_codes, []);
  assert.ok(!result.notes.join("").includes("計算に入りません"));
  assert.equal((result.change?.value as { budget_yen: number }).budget_yen, 10000);
}
const car = {
  ...f.wish_car,
  codes: ["two_cars"],
  source: "legacy",
  state: "legacy",
  budgetYen: 100,
  marks: ["two_car_total_unconfirmed"],
} as const;
assert.equal(sheetState({ ...d, key: "wish_car" }, car, draftOf(car)).change, null);
const bad = { ...h, marks: ["needs_confirmation"] } as const;
assert.deepEqual(draftOf(bad).codes, []);
assert.equal(sheetState(d, bad, draftOf(bad)).change, null);
const prior = { ...latest, currentHomeMonthlyYen: 20 };
assert.deepEqual(buildChange(d, prior, numberEdit(draftOf(prior), "current", "20"))?.value, {
  current_home_monthly_yen: 20,
});
for (const items of [[], [" "], ["あ".repeat(201)], Array(11).fill("例")]) {
  assert.equal(
    buildChange({ ...l, key: "values", kind: "values" }, f.values, { ...draftOf(f.values), items }),
    null,
  );
}
