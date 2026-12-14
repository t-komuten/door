import { isWishWanted, normalizeWishDetails } from "./calc";
import {
  WISH_KEYS, WISH_LABELS, type Assumptions, type Profile, type WishDetail, type WishKey,
} from "./types";

// 入口14問の共通確定処理（M-01の結果ジャンプ分）。
// 「次へ」でもヘッダーの「結果を見る」でも、表示・計算・保存はこの結果だけを使う。
// 年齢は明示的に操作した値だけ（未操作・飛ばす場合は未入力のnull）、
// 働き方は飛ばす／空欄なら未入力で、
// 以前の職名を残さない。否定・未決定の願い予算もここで0円にそろえる。
// 途中保存はここでは作らない。確定した内容を保存するのは結果画面の操作だけ。
export interface OnboardingDraft {
  profile: Profile;
  /** 明示操作した年齢、または保存済み年齢。未操作・スキップはnull */
  age: number | null;
  jobText: string;
  jobSkipped: boolean;
  monthlyLivingYen: number | undefined;
  wishes: Partial<Record<WishKey, WishDetail>>;
}

export function confirmOnboardingDraft(d: OnboardingDraft): {
  profile: Profile;
  patch: Partial<Assumptions>;
} {
  const wantDetails = normalizeWishDetails(d.wishes);
  return {
    profile: {
      ...d.profile,
      age: d.age,
      current_job_title: d.jobSkipped ? null : d.jobText.trim() || null,
    },
    patch: {
      onboarded: true,
      wants: WISH_KEYS
        .filter((key) => isWishWanted(key, wantDetails[key]?.choice))
        .map((key) => WISH_LABELS[key]),
      wantDetails,
      monthlyLivingYen: d.monthlyLivingYen,
    },
  };
}
