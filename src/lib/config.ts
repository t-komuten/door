// DOOR PROJECT（2026-12-13決定）。D.O.O.R. — Dream, Objective, Onward, Reality。
export const APP_NAME = "D.O.O.R.";
export const TABS = [
  { id: "summary", label: "これから" },
  { id: "future", label: "未来" },
  { id: "actions", label: "ホーム" },
  { id: "me", label: "いまの私" },
] as const;
export type TabId = (typeof TABS)[number]["id"];
