// DOOR PROJECT（2026-12-13決定）。D.O.O.R. — Dream, Objective, Onward, Reality。
export const APP_NAME = "D.O.O.R.";
export const TABS = [
  { id: "summary", label: "まとめ", hint: "結論" },
  { id: "future", label: "これから", hint: "10年の道" },
  { id: "me", label: "いまの私", hint: "現在地" },
  { id: "actions", label: "やること", hint: "一手" },
  { id: "money", label: "お金の内訳", hint: "計算" },
] as const;
export type TabId = (typeof TABS)[number]["id"];
