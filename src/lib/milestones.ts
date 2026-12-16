import type { Assumptions, Profile } from "./types";

// 10年後の目標から1/3/5年を等比逆算する。保存時の補完と、入力前のプレビューで共通。
export function backcastValues(target: number | null | undefined,
  current: number | null | undefined): Record<number, number> | null {
  if (target == null || target <= 0 || current == null || current <= 0) return null;
  return Object.fromEntries([1, 3, 5].map((y) =>
    [y, Math.round(current * Math.pow(target / current, y / 10))]));
}

// 10年後の目標から1/3/5年を等比逆算で補完。手で直した目安は上書きしない。
export function backcast(a: Assumptions, profile?: Profile): Assumptions {
  const milestones = { ...a.milestones };
  const fill = (target: number | undefined, current: number | null | undefined,
    key: "incomeYen" | "assetsYen", manualKey: "income" | "assets") => {
    const values = backcastValues(target, current);
    if (!values) return;
    for (const y of [1, 3, 5]) {
      if (a.milestonesManual?.[String(y)]?.[manualKey]) continue;
      milestones[String(y)] = { ...milestones[String(y)], [key]: values[y] };
    }
  };
  fill(a.targetIncomeYen, profile?.current_income_yen, "incomeYen", "income");
  fill(a.targetAssetsYen, profile?.current_assets_yen, "assetsYen", "assets");
  return { ...a, milestones };
}

// 保存値は残し、現在の条件で使える項目だけを表示・計算に渡す。
export function activeMilestones(a: Assumptions, profile: Profile) {
  const active: NonNullable<Assumptions["milestones"]> = {};
  const income = (a.targetIncomeYen ?? 0) > 0 && (profile.current_income_yen ?? 0) > 0;
  const assets = (a.targetAssetsYen ?? 0) > 0 && (profile.current_assets_yen ?? 0) > 0;
  for (const [year, row] of Object.entries(a.milestones ?? {})) {
    const manual = a.milestonesManual?.[year];
    const incomeYen = income || manual?.income ? row.incomeYen : undefined;
    const assetsYen = assets || manual?.assets ? row.assetsYen : undefined;
    if (incomeYen != null || assetsYen != null) active[year] = { incomeYen, assetsYen };
  }
  return active;
}

export function editMilestone(a: Assumptions, year: number, field: "income" | "assets",
  value: number | null): Assumptions {
  const manual = { ...a.milestonesManual?.[year] };
  if (value == null) delete manual[field];
  else manual[field] = true;
  return {
    ...a,
    milestones: { ...a.milestones,
      [year]: { ...a.milestones?.[year], [field + "Yen"]: value ?? undefined } },
    milestonesManual: { ...a.milestonesManual, [year]: manual },
  };
}
