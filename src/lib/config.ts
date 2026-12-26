// DOOR PROJECT（2026-12-13決定）。D.O.O.R. — Dream, Objective, Onward, Reality。
export const APP_NAME = "D.O.O.R.";
export const TABS = [
  { id: "summary", label: "人生計画" },
  { id: "future", label: "キャリア" },
  { id: "actions", label: "ホーム" },
  { id: "records", label: "日々の記録" },
  { id: "me", label: "いまの私" },
] as const;
export type TabId = (typeof TABS)[number]["id"];
