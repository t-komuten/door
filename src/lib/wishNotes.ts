import type { WishDetail, WishKey } from "./types";

export const studyAbroadChoices = ["留学させたい", "本人が望めば応援", "考えていない", "決めていない"];

export function wishNotes(key: WishKey, detail: WishDetail = {}) {
  if (key === "education" && detail.studyAbroadChoice === undefined &&
      detail.note && studyAbroadChoices.includes(detail.note)) {
    return { studyAbroadChoice: detail.note, note: "" };
  }
  return { studyAbroadChoice: detail.studyAbroadChoice, note: detail.note ?? "" };
}

export function editWishNote(key: WishKey, detail: WishDetail = {}, note: string): WishDetail {
  const current = wishNotes(key, detail);
  if (note === current.note) return detail;
  // 留学未回答でも、選択肢と同じ自由文を旧回答と区別する。
  return key === "education"
    ? { ...detail, studyAbroadChoice: current.studyAbroadChoice ?? "", note }
    : { ...detail, note };
}
