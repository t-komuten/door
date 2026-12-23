// DOOR PROJECT（2026-12-13決定）。D.O.O.R. — Dream, Objective, Onward, Reality。
export const APP_NAME = "D.O.O.R.";
export const TABS = [
  { id: "summary", label: "計画" },
  { id: "future", label: "これから" },
  { id: "actions", label: "ホーム" },
  { id: "me", label: "いまの私" },
  { id: "records", label: "日々の記録" },
] as const;
export type TabId = (typeof TABS)[number]["id"];
