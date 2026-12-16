import assert from "node:assert";
import {
  money,
  display,
  combined,
  selected,
  amountDefinition,
  type Definition,
  type Field,
} from "../src/lib/fieldDisplay";
import { readPlan } from "../src/lib/readAdapter";
import { FIELD_STATES } from "../src/lib/fieldStates";
const f = readPlan({ profile: null, assumptions: {}, fieldStates: [] }).fields;
const d: Definition = {
  key: "wish_travel",
  kind: "wish",
  title: "旅",
  description: "",
  calculated: true,
  withoutCode: { heading: "年額", unit: "年", boundary: "毎年" },
  byCode: { other: { heading: "総額", unit: "回", boundary: "一度" } },
};
assert.deepEqual(
  ["other", ""].map((c) => {
    const a = amountDefinition(d, c ? [c] : []);
    return [a.heading, a.unit, a.boundary];
  }),
  [
    ["総額", "回", "一度"],
    ["年額", "年", "毎年"],
  ],
);
assert.deepEqual(
  [null, 0, 1e8, 100500000, 120000000, 123456789].map((n) => money(n)),
  ["", "0円", "1億円", "1億50万円", "1億2,000万円", "123,456,789円"],
);
const view = (x: Field) => display(x, x.key === d.key ? d : { key: x.key, title: "例", description: "", kind: "number", calculated: true });
const numeric = {
  ...f.current_income,
  value: 10000,
  origin: "range",
  source: "row",
  state: "confirmed",
} as const;
assert.equal(view(numeric).mark, "");
assert.equal(view(numeric).source, "回答（範囲から）");
assert.equal(view({ ...numeric, state: "auto" }).value, "約1万円");
assert.equal(view({ ...numeric, state: "unconfirmed" }).included, false);
assert.equal(view({ ...numeric, state: "unconfirmed" }).value, "");
assert.equal(combined([]), "未確認");
const actual = { ...numeric, origin: "document_actual" } as const;
assert.equal(combined([actual]), "実績");
assert.equal(combined([actual, numeric]), "回答を含む");
assert.equal(combined([actual, { ...numeric, origin: "draft" }]), "推定を含む");
assert.equal(combined([actual, f.age]), "未確認を含む");
assert.equal(combined([actual, { ...numeric, source: "legacy" }]), "以前の入力を含む");
const after = { ...f.income_after_60, codes: ["keep"] } as const;
for (const state of [...FIELD_STATES, null]) {
  const a = { ...after, state };
  assert.equal(selected(a).length, state === "confirmed" ? 1 : 0);
  if (state !== "confirmed") assert.equal(view(a).mark, "仮案");
}
const bad = {
  ...after,
  state: "confirmed",
  marks: ["needs_confirmation"],
  unreadableCodes: [{ slot: "choice", code: "SECRET" }],
} as const;
assert.deepEqual(selected(bad), []);
assert.ok(!/SECRET|keep|confirmed/.test(JSON.stringify(view(bad))));
assert.ok(
  view({ ...bad, legacyText: "原文" })
    .notes.join("")
    .includes("原文"),
);
const living = view({
  ...f.monthly_living,
  value: 0,
  state: "legacy",
  source: "legacy",
  marks: ["living_housing_unconfirmed"],
});
assert.equal(living.mark, "以前の入力");
assert.ok(living.included);
for (const state of [null, "unset", "unknown", "undecided", "unconfirmed"] as const)
  assert.ok(
    view({ ...f.spouse_income, state, marks: ["zero_for_calculation"] })
      .notes.join("")
      .includes("計算では0円"),
  );
const house = { ...f.housing, codes: ["buy"], state: "confirmed", marks: ["amount_unreflected"] } as const;
assert.ok(view(house).notes.join("").includes("入っていない"));
assert.ok(
  view({ ...house, timing: "timing_undecided" })
    .notes.join("")
    .includes("決めていない"),
);
assert.ok(
  view({ ...house, marks: ["budget_later"] })
    .notes.join("")
    .includes("金額はまだ"),
);
const car = view({
  ...f.wish_car,
  codes: ["two_cars"],
  budgetYen: 10000,
  state: "legacy",
  marks: ["two_car_total_unconfirmed"],
});
assert.equal(car.previous, "前の金額 1万円");
assert.equal(car.included, false);
assert.equal(view({ ...f.wish_travel, ownWords: "旅", state: "confirmed", budgetYen: 0 }).included, true);
console.log("fieldDisplay passed");
