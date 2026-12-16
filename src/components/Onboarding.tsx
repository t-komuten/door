import { editWishNote, selectStudyAbroad, studyAbroadChoices, wishNotes } from "../lib/wishNotes";
import { useEffect, useState, type ReactNode } from "react";
import Logo from "./Logo";
import {
  isWishBudgetExcluded, lifePlan, normalizeWishDetails, withWishChoice,
} from "../lib/calc";
import { confirmOnboardingDraft } from "../lib/onboardingDraft";
import { manYen } from "../lib/format";
import { type Assumptions, type Profile, type WishDetail, type WishKey } from "../lib/types";

// 入口14問（プロトタイプ踏襲）:
// 年齢→家族構成→地域→働き方→年収→資産→月の生活費→家→車→旅行→教育→老後→大きなやりたいこと→結果
// 本人は入力者ではなく承認者。選択肢中心、全てスキップ可、「どれも違う／決めていない」の受け皿つき。
// 願い6項目は 選び方＋時期＋予算 を1画面で聞く。
const INCOME_CHOICES: [string, number][] = [
  ["〜400万円", 3_500_000], ["400〜600万円", 5_000_000], ["600〜800万円", 7_000_000],
  ["800〜1,000万円", 9_000_000], ["1,000〜1,500万円", 12_000_000], ["1,500万円〜", 18_000_000],
];
const ASSET_CHOICES: [string, number][] = [
  ["〜100万円", 500_000], ["100〜500万円", 3_000_000], ["500〜1,000万円", 7_500_000],
  ["1,000〜3,000万円", 20_000_000], ["3,000〜5,000万円", 40_000_000],
  ["5,000万円〜1億円", 75_000_000], ["1億円〜", 120_000_000],
];
const LIVING_CHOICES: [string, number][] = [
  ["〜25万円", 220_000], ["25〜35万円", 300_000], ["35〜50万円", 420_000],
  ["50〜70万円", 600_000], ["70〜100万円", 850_000], ["100万円〜", 1_100_000],
];
// 標準の目安（家族構成・地域から）
function standardMonthly(family: string | null, region: string | null): number {
  let base = 280_000;
  if (family === "単身") base = 180_000;
  else if (family === "夫婦のみ") base = 260_000;
  else if (family === "夫婦＋子1人") base = 340_000;
  else if (family === "夫婦＋子2人") base = 400_000;
  else if (family === "夫婦＋子3人以上") base = 460_000;
  if (region === "東京都心" || region === "首都圏（東京近郊）") base += 60_000;
  if (region === "地方・郊外") base -= 40_000;
  return base;
}
const FAMILY_CHOICES = ["単身", "夫婦のみ", "夫婦＋子1人", "夫婦＋子2人", "夫婦＋子3人以上", "決めていない"];
const REGION_CHOICES = ["東京都心", "首都圏（東京近郊）", "地方都市", "地方・郊外", "決めていない"];
const JOB_CHOICES = ["会社員", "会社員（管理職）", "会社員（役員）", "会社員＋副業・事業", "自営業・フリーランス", "経営者", "決めていない"];
const TIMING_CHOICES = ["1年以内", "3年以内", "5年以内", "10年以内", "決めていない"];

interface WishSpec {
  key: WishKey;
  question: string;
  lead: string;
  choices: string[];
  budgetLabel: string;
  budgets: [string, number][];
  timing?: boolean;
  abroad?: boolean;
}
const WISH_SPECS: WishSpec[] = [
  { key: "house", question: "家はどうする？",
    lead: "買うかどうかと、だいたいの総額で大丈夫です。",
    choices: ["買う", "買い替える", "二拠点で買う", "今の家に住み続ける", "賃貸でいく", "買わない", "決めていない"],
    budgetLabel: "予算は？", timing: true,
    budgets: [["〜3,000万円", 25_000_000], ["3,000〜5,000万円", 40_000_000],
      ["5,000〜8,000万円", 65_000_000], ["8,000万〜1.2億円", 100_000_000],
      ["1.2億〜1.6億円", 140_000_000], ["1.6億円〜", 180_000_000]] },
  { key: "car", question: "車はどうする？",
    lead: "1台分の目安で大丈夫です。買い替えは計算で見込みます。",
    choices: ["今の車を維持", "買い替える", "新たに買う", "2台持ち", "持たない（カーシェア等）", "決めていない"],
    budgetLabel: "予算は？",
    budgets: [["〜200万円", 1_500_000], ["200〜400万円", 3_000_000],
      ["400〜600万円", 5_000_000], ["600〜900万円", 7_500_000], ["900万円〜", 11_000_000]] },
  { key: "travel", question: "旅行はどれくらい？",
    lead: "1年あたりの目安で大丈夫です。",
    choices: ["年1回", "年2〜3回", "年4回以上", "数年に1回", "行かない", "決めていない"],
    budgetLabel: "年の予算は？",
    budgets: [["年30万円", 300_000], ["年50万円", 500_000], ["年100万円", 1_000_000],
      ["年150万円", 1_500_000], ["年300万円", 3_000_000]] },
  { key: "education", question: "子どもの教育は？",
    lead: "全部合わせた総額の目安で大丈夫です。いなければ飛ばしてください。",
    choices: ["公立中心", "私立も視野", "大学まで応援", "大学院・専門まで応援", "子どもはいない", "対象なし", "決めていない"],
    budgetLabel: "教育費の総額は？", abroad: true,
    budgets: [["〜500万円", 4_000_000], ["500〜1,000万円", 7_500_000],
      ["1,000〜2,000万円", 15_000_000], ["2,000〜3,000万円", 25_000_000], ["3,000万円〜", 40_000_000]] },
  { key: "oldage", question: "老後はどう暮らす？",
    lead: "年金に上乗せする、ゆとり分の総額の目安で大丈夫です。",
    choices: ["今の水準で穏やかに", "趣味・旅行を楽しむ", "地方でゆっくり", "働きながら暮らす", "家族の近くで暮らす", "決めていない"],
    budgetLabel: "ゆとり分はいくら？",
    budgets: [["ゆとり費なし", 0], ["500万円", 5_000_000], ["1,000万円", 10_000_000],
      ["3,000万円", 30_000_000], ["5,000万円〜", 60_000_000]] },
  { key: "big", question: "大きなやりたいことは？",
    lead: "起業、留学、別荘など。総額の目安で大丈夫です。",
    choices: ["特になし", "車・家電などの買い替え", "趣味・推し活", "起業・事業への投資", "資格・学び直し", "決めていない"],
    budgetLabel: "金額は？",
    budgets: [["〜300万円", 2_000_000], ["300〜500万円", 4_000_000],
      ["500〜1,000万円", 7_500_000], ["1,000〜3,000万円", 20_000_000], ["3,000万円〜", 40_000_000]] },
];

export interface OnboardingResult {
  profile: Profile;
  patch: Partial<Assumptions>;
}

export default function Onboarding({ initial, initialAssump, onFinish, step: rawStep, onStepChange }: {
  initial: Profile;
  initialAssump?: Assumptions;
  onFinish: (result: OnboardingResult) => void;
  step: number;
  onStepChange: (step: number) => void;
}) {
  // 1..13=質問（挨拶は1問目に統合）、14=結果。進捗はヘッダー（App）が表示する。
  // 範囲外のstep（初期値0など）が来ても真っ白にならないよう丸める。
  const step = Math.min(14, Math.max(1, rawStep));
  useEffect(() => window.scrollTo(0, 0), [step]);
  const setStep = (v: number | ((s: number) => number)) =>
    onStepChange(typeof v === "function" ? v(step) : v);
  const [draft, setDraft] = useState<Profile>({ ...initial });
  // 未操作の年齢はnull。スライダーの初期位置（35）を本人の年齢として保存しない。
  const [age, setAge] = useState<number | null>(initial.age);
  const [ageSkipped, setAgeSkipped] = useState(false);
  const chooseAge = (v: number) => { setAgeSkipped(false); setAge(Math.min(85, Math.max(18, v))); };
  const [jobText, setJobText] = useState(initial.current_job_title ?? "");
  const [jobSkipped, setJobSkipped] = useState(false);
  const [living, setLiving] = useState<number | undefined>(initialAssump?.monthlyLivingYen);
  const [wishes, setWishes] = useState<Partial<Record<WishKey, WishDetail>>>(
    initialAssump?.wantDetails ?? {});
  const total = 14;

  const next = () => setStep((s) => Math.min(s + 1, total));
  const back = () => setStep((s) => Math.max(s - 1, 1));
  // 選択肢は選ぶだけ。全質問共通の下部「次へ」で進む（プロトタイプの固定バー）。
  const pick = (patch: Partial<Profile>) => setDraft((d) => ({ ...d, ...patch }));
  const NEXT_LABELS = ["家族構成", "住む地域", "今の働き方", "今の年収", "今の資産",
    "月の生活費", "家", "車", "旅行", "子どもの教育", "老後", "大きなやりたいこと", "結果"];
  const advance = () => {
    if (step === 1) pick({ age });
    if (step >= 8 && step <= 13) {
      // 否定・未決定のあとに予算チップを触っても、進む時点で0円にそろえる（H-05共通規則）。
      setWishes((w) => normalizeWishDetails(w));
    }
    next();
  };
  // 「次へ」でもヘッダーの結果ジャンプでも、表示・計算・保存は同じ確定結果を使う。
  const confirmed = confirmOnboardingDraft({
    profile: draft, age, jobText, jobSkipped,
    monthlyLivingYen: living, wishes,
  });
  const wants = confirmed.patch.wants ?? [];
  const finish = () => onFinish(confirmed);

  const choiceList = (choices: [string, number][], selected: number | null | undefined,
    onPick: (v: number | null) => void) => (
    <div className="choice-list">
      {choices.map(([label, value]) => (
        <button key={label} className="choice" aria-pressed={selected === value}
          onClick={() => onPick(value)}>{label}</button>
      ))}
      <button className="choice muted" onClick={() => onPick(null)}>
        答えたくない／分からない
      </button>
    </div>
  );
  const textChoices = (choices: string[], selected: string | null | undefined,
    onPick: (v: string | null) => void) => (
    <div className="choice-list">
      {choices.map((c) => (
        <button key={c} className="choice" aria-pressed={selected === c}
          onClick={() => onPick(c)}>{c}</button>
      ))}
      <button className="choice muted" onClick={() => onPick(null)}>
        どれも違う／答えたくない
      </button>
    </div>
  );

  const wishStep = (spec: WishSpec): ReactNode => {
    const cur = wishes[spec.key] ?? {};
    const notes = wishNotes(spec.key, cur);
    const set = (patch: Partial<WishDetail>) =>
      setWishes((w) => ({ ...w, [spec.key]: { ...w[spec.key], ...patch } }));
    return (
      <>
        <h1>{spec.question}</h1>
        <p className="lead">{spec.lead}</p>
        <div className="chips">
          {[...spec.choices, "どれも違う"].map((c) => (
            <button key={c} className="chip" aria-pressed={cur.choice === c}
              onClick={() => setWishes((w) => ({
                ...w, [spec.key]: withWishChoice(spec.key, w[spec.key], c),
              }))}>{c}</button>
          ))}
        </div>
        {spec.timing && ["買う", "買い替える", "二拠点で買う"].includes(cur.choice ?? "") && (
          <>
            <label>いつ頃？</label>
            <div className="chips">
              {TIMING_CHOICES.map((t) => (
                <button key={t} className="chip" aria-pressed={cur.timing === t}
                  onClick={() => set({ timing: t })}>{t}</button>
              ))}
            </div>
          </>
        )}
        {spec.abroad && !["子どもはいない", "対象なし"].includes(cur.choice ?? "") && (
          <>
            <label>留学は？</label>
            <div className="chips">
              {studyAbroadChoices.map((t) => (
                <button key={t} className="chip" aria-pressed={notes.studyAbroadChoice === t}
                  onClick={() => setWishes((w) => ({
                    ...w, education: selectStudyAbroad(w.education, t),
                  }))}>{t}</button>
              ))}
            </div>
          </>
        )}
        <label>{spec.budgetLabel}</label>
        <div className="chips">
          {spec.budgets.map(([label, value]) => (
            <button key={label} className="chip" aria-pressed={cur.budgetYen === value}
              onClick={() => set({ budgetYen: value })}>{label}</button>
          ))}
          <button className="chip" aria-pressed={cur.budgetYen == null}
            onClick={() => set({ budgetYen: undefined })}>決めていない</button>
        </div>
        {isWishBudgetExcluded(spec.key, cur.choice) && (cur.budgetYen ?? 0) > 0 && (
          <p className="note">「{cur.choice}」のため、この予算は計算に入れていません。</p>
        )}
        <label>一言メモを書く（任意）</label>
        <input placeholder="「どれも違う」ときはここに一言" maxLength={200}
          defaultValue={notes.note} key={`${spec.key}-${notes.note}`}
          onBlur={(e) => {
            const note = e.target.value;
            if (note !== notes.note) setWishes((w) => ({
              ...w, [spec.key]: editWishNote(spec.key, w[spec.key], note),
            }));
          }} />
      </>
    );
  };

  const plan = lifePlan({
    age: confirmed.profile.age, monthlyLivingYen: living,
    wishes: confirmed.patch.wantDetails,
    pensionMonthlyYen: initialAssump?.pensionMonthlyYen,
    spouseIncomeYen: initialAssump?.spouseIncomeYen,
  });

  return (
    <section className="onboarding">
      <p className="save-hint">
        {step < 14
          ? "答えはまだ保存されていません。結果画面の「まとめを見る」で保存します。途中で再読み込みすると、答えは残りません。"
          : "まだ保存されていません。「まとめを見る」を押したときに保存します。"}
      </p>
      {step === 1 && (
        <>
          <section className="greeting-card">
            <img className="scene-img" src="./illustrations/points-round-v1.png" alt="" />
            <p className="greeting-text">
              <strong>こんにちは、D.O.O.R.です。</strong>
              一緒に、人生の設計図を描きましょう。人生の計画から、キャリアを設計する。
              叶えたい暮らしを聞かせてもらって、そこから「必要な年収」と「10年後の姿」を逆算し、
              一歩ずつ進む道筋を出します。全部で14問、選ぶだけ・スキップOKです。
            </p>
          </section>
          <h1>年齢は？</h1>
          <p className="lead">10年後の姿を考えるための目安にします。触らなければ未入力のまま進みます。</p>
          <div className="age-row">
            <button className="stepper" onClick={() => chooseAge((age ?? 35) - 1)} aria-label="1歳下げる">−</button>
            <div className="age-value">{age ?? "—"}<span>歳</span></div>
            <button className="stepper" onClick={() => chooseAge((age ?? 35) + 1)} aria-label="1歳上げる">＋</button>
          </div>
          <input type="range" min={18} max={85} value={age ?? 35}
            onChange={(e) => chooseAge(Number(e.target.value))}
            onClick={(e) => chooseAge(Number(e.currentTarget.value))} aria-label="年齢" />
          <div className="choice-list">
            <button className="choice muted" aria-pressed={ageSkipped}
              onClick={() => { setAgeSkipped(true); setAge(null); }}>決めていない</button>
          </div>
        </>
      )}
      {step === 2 && (
        <>
          <h1>家族構成は？</h1>
          <p className="lead">暮らしの前提にします。</p>
          {textChoices(FAMILY_CHOICES, draft.family_type,
            (v) => pick({ family_type: v }))}
        </>
      )}
      {step === 3 && (
        <>
          <h1>住む地域は？</h1>
          <p className="lead">家や生活費の目安にします。</p>
          {textChoices(REGION_CHOICES, draft.region, (v) => pick({ region: v }))}
        </>
      )}
      {step === 4 && (
        <>
          <h1>今の働き方は？</h1>
          <p className="lead">近いものを選んでください。一言足しても大丈夫です。</p>
          <div className="choice-list">
            {JOB_CHOICES.map((j) => (
              <button key={j} className="choice" aria-pressed={jobText === j}
                onClick={() => { setJobSkipped(false); setJobText(j); }}>{j}</button>
            ))}
          </div>
          <label htmlFor="job-text">一言（任意）</label>
          <input id="job-text" value={jobText} placeholder="例：営業マネージャー"
            onChange={(e) => { setJobSkipped(false); setJobText(e.target.value); }} />
          <div className="choice-list">
            <button className="choice muted" aria-pressed={jobSkipped}
              onClick={() => { setJobSkipped(true); setJobText(""); }}>決めていない／飛ばす</button>
          </div>
        </>
      )}
      {step === 5 && (
        <>
          <h1>今の年収は？</h1>
          <p className="lead">レンジでOK。複数収入は合計の概算で。</p>
          {choiceList(INCOME_CHOICES, draft.current_income_yen,
            (v) => pick({ current_income_yen: v }))}
        </>
      )}
      {step === 6 && (
        <>
          <h1>今の資産は？</h1>
          <p className="lead">預金・投資の合計の目安でOK。</p>
          {choiceList(ASSET_CHOICES, draft.current_assets_yen,
            (v) => pick({ current_assets_yen: v }))}
        </>
      )}
      {step === 7 && (
        <>
          <h1>月の生活費は？</h1>
          <p className="lead">旅行・教育・住宅のような大きな出費は別に数えるので、ここには入れません。</p>
          {(draft.family_type || draft.region) && (
            <button className="choice" style={{ width: "100%", marginBottom: 10 }}
              aria-pressed={living === standardMonthly(draft.family_type, draft.region)}
              onClick={() => setLiving(standardMonthly(draft.family_type, draft.region))}>
              標準の目安でいく　月{manYen(standardMonthly(draft.family_type, draft.region))}
            </button>
          )}
          {choiceList(LIVING_CHOICES, living ?? null,
            (v) => setLiving(v ?? undefined))}
        </>
      )}
      {step >= 8 && step <= 13 && wishStep(WISH_SPECS[step - 8])}
      {step === 14 && (
        <>
          <section className="greeting-card">
            <img className="scene-img" src="./illustrations/points-road-v1.png" alt="" />
            <p className="greeting-text">
              <strong>入力、おつかれさまでした。</strong>
              {plan.ageMissing
                ? "あなたの答えをまとめました。年齢を入れると、必要な年収が出ます。"
                : "あなたの答えから、必要な年収と10年後の姿を逆算しました。あとは結果を見るだけです。"}
              一歩ずつ進めば、その先で扉が開きます。
            </p>
          </section>
          {!plan.ageMissing && plan.requiredIncomeYen != null ? (
            <section className="card hero-panel">
              <p className="hero-label">◎ 必要な年収（概算）</p>
              <p className="hero-value">{manYen(plan.requiredIncomeYen)}</p>
              <p className="lead">
                生涯に必要なお金 {plan.lifetimeYen >= 1e8
                  ? `${(Math.round((plan.lifetimeYen / 1e8) * 100) / 100).toLocaleString("ja-JP")}億円`
                  : manYen(plan.lifetimeYen)} から逆算
              </p>
            </section>
          ) : plan.ageMissing ? (
            <section className="card">
              <p className="lead">年齢を入れると、必要な年収が出ます。</p>
              <button className="ghost" onClick={() => setStep(1)}>年齢を入れる</button>
            </section>
          ) : (
            <p className="lead">
              まだ数字が少ないので、必要な年収は出していません。
              「まとめ」から、少しずつ埋めていけます。
            </p>
          )}
          <section className="card">
            <h2>入れたこと</h2>
            {confirmed.profile.age != null && <div className="row">年齢　{confirmed.profile.age}歳</div>}
            {draft.family_type && <div className="row">家族構成　{draft.family_type}</div>}
            {draft.region && <div className="row">地域　{draft.region}</div>}
            {confirmed.profile.current_job_title && <div className="row">働き方　{confirmed.profile.current_job_title}</div>}
            {draft.current_income_yen != null && <div className="row">年収　だいたい{manYen(draft.current_income_yen)}</div>}
            {draft.current_assets_yen != null && <div className="row">資産　だいたい{manYen(draft.current_assets_yen)}</div>}
            {living != null && <div className="row">月の生活費　だいたい{manYen(living)}</div>}
            {wants.length > 0 && <div className="row">大事にしたいこと　{wants.join("・")}</div>}
          </section>
          <button className="primary" onClick={finish}>まとめを見る</button>
          <button className="ghost" onClick={() => setStep(1)}>入力に戻る</button>
        </>
      )}
      {step < 14 && (
        <nav className="onboarding-nav" aria-label="入力の移動">
          <button className="onboarding-back" onClick={back} disabled={step === 1}>← 戻る</button>
          <button className="primary onboarding-next" onClick={advance}>
            次へ（{NEXT_LABELS[step - 1]}）
          </button>
        </nav>
      )}
    </section>
  );
}
