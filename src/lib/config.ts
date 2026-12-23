// DOOR PROJECT（2026-12-13決定）。D.O.O.R. — Dream, Objective, Onward, Reality。
export const APP_NAME = "D.O.O.R.";
export const TABS = [
  { id: "summary", label: "まとめ" },
  { id: "future", label: "これから" },
  { id: "me", label: "いまの私" },
  { id: "actions", label: "やること" },
  { id: "money", label: "お金の内訳" },
] as const;
export type TabId = (typeof TABS)[number]["id"];
