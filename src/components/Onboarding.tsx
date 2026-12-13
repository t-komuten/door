import { useState } from "react";
import Logo from "./Logo";
import { manYen } from "../lib/format";
import type { Profile } from "../lib/types";

// 入口フロー（プロトタイプ踏襲）: 挨拶 → 事実を1画面1質問 → 結論へ。
// 本人は入力者ではなく承認者。選択肢中心、全てスキップ可、「どれも違う／決めていない」の受け皿つき。
const INCOME_CHOICES: [string, number][] = [
  ["300万円未満", 2_500_000], ["300〜500万円", 4_000_000], ["500〜700万円", 6_000_000],
  ["700〜1,000万円", 8_500_000], ["1,000万円以上", 12_000_000],
];
const ASSET_CHOICES: [string, number][] = [
  ["ほぼなし", 0], ["〜100万円", 500_000], ["100〜500万円", 3_000_000],
  ["500〜1,000万円", 7_500_000], ["1,000〜3,000万円", 20_000_000], ["3,000万円以上", 40_000_000],
];
const SAVING_CHOICES: [string, number][] = [
  ["今はしていない", 0], ["月〜3万円", 20_000], ["月3〜10万円", 50_000],
  ["月10〜20万円", 150_000], ["月20万円以上", 250_000],
];
const JOB_CHOICES = ["会社員", "経営・役員", "フリーランス", "公務員", "その他"];
const WANT_CHOICES = ["家", "旅行", "子どもの教育", "車", "老後の暮らし", "まだ決めていない"];

export default function Onboarding({ initial, onFinish }: {
  initial: Profile;
  onFinish: (profile: Profile, wants: string[]) => void;
}) {
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Profile>({ ...initial });
  const [age, setAge] = useState<number>(initial.age ?? 35);
  const [jobText, setJobText] = useState(initial.current_job_title ?? "");
  const [wants, setWants] = useState<string[]>([]);
  const total = 7; // 挨拶 + 質問6

  const next = () => setStep((s) => Math.min(s + 1, total - 1));
  const back = () => setStep((s) => Math.max(s - 1, 0));
  const pick = (patch: Partial<Profile>) => { setDraft((d) => ({ ...d, ...patch })); next(); };
  const finish = () => onFinish({ ...draft, current_job_title: jobText.trim() || draft.current_job_title }, wants);

  const choiceList = (choices: [string, number][], field: keyof Profile) => (
    <div className="choice-list">
      {choices.map(([label, value]) => (
        <button key={label} className="choice" aria-pressed={draft[field] === value}
          onClick={() => pick({ [field]: value } as Partial<Profile>)}>
          {label}
        </button>
      ))}
      <button className="choice muted" onClick={() => pick({ [field]: null } as Partial<Profile>)}>
        答えたくない／分からない
      </button>
    </div>
  );

  return (
    <section className="onboarding">
      <div className="progress" aria-hidden>
        <div style={{ width: `${((step + 1) / total) * 100}%` }} />
      </div>
      {step === 0 && (
        <>
          <div className="hero-logo"><Logo size={72} /></div>
          <h1>こんにちは、D.O.O.R.です</h1>
          <p className="lead">
            まずは今のことを、選ぶだけで教えてください。
            分からないところは飛ばして大丈夫です。あとからいつでも直せます。
          </p>
          <button className="primary" onClick={next}>はじめる</button>
          <button className="ghost" onClick={finish}>あとで入れる</button>
        </>
      )}
      {step === 1 && (
        <>
          <h1>年齢は？</h1>
          <p className="lead">10年後の姿を考えるための目安にします。</p>
          <div className="age-row">
            <button className="stepper" onClick={() => setAge((a) => Math.max(18, a - 1))} aria-label="1歳下げる">−</button>
            <div className="age-value">{age}<span>歳</span></div>
            <button className="stepper" onClick={() => setAge((a) => Math.min(85, a + 1))} aria-label="1歳上げる">＋</button>
          </div>
          <input type="range" min={18} max={85} value={age}
            onChange={(e) => setAge(Number(e.target.value))} aria-label="年齢" />
          <button className="primary" onClick={() => pick({ age })}>これで進む</button>
          <button className="ghost" onClick={() => pick({ age: null })}>飛ばす</button>
        </>
      )}
      {step === 2 && (
        <>
          <h1>今の仕事は？</h1>
          <p className="lead">近いものを選んでください。一言足しても大丈夫です。</p>
          <div className="choice-list">
            {JOB_CHOICES.map((j) => (
              <button key={j} className="choice" aria-pressed={jobText === j}
                onClick={() => setJobText(j)}>{j}</button>
            ))}
          </div>
          <label htmlFor="job-text">一言（任意）</label>
          <input id="job-text" value={jobText} placeholder="例：営業マネージャー"
            onChange={(e) => setJobText(e.target.value)} />
          <button className="primary" onClick={next}>次へ</button>
          <button className="ghost" onClick={() => { setJobText(""); next(); }}>飛ばす</button>
        </>
      )}
      {step === 3 && (
        <>
          <h1>年収は、だいたい？</h1>
          <p className="lead">正確でなくて大丈夫です。近いところを選んでください。</p>
          {choiceList(INCOME_CHOICES, "current_income_yen")}
        </>
      )}
      {step === 4 && (
        <>
          <h1>今の資産は、だいたい？</h1>
          <p className="lead">預金と投資を合わせた、ざっくりの額で大丈夫です。</p>
          {choiceList(ASSET_CHOICES, "current_assets_yen")}
        </>
      )}
      {step === 5 && (
        <>
          <h1>毎月の積立は？</h1>
          <p className="lead">投資や貯金に回している分です。今していなければ、それも大事な現在地です。</p>
          {choiceList(SAVING_CHOICES, "monthly_saving_yen")}
        </>
      )}
      {step === 6 && (
        <>
          <h1>これから、大事にしたいのは？</h1>
          <p className="lead">いくつ選んでも大丈夫です。ここから先の計画の当たりをつけます。</p>
          <div className="chips">
            {WANT_CHOICES.map((w) => (
              <button key={w} className="chip" aria-pressed={wants.includes(w)}
                onClick={() => setWants((prev) =>
                  prev.includes(w) ? prev.filter((x) => x !== w) : [...prev, w])}>
                {w}
              </button>
            ))}
          </div>
          {(draft.current_income_yen != null || draft.current_assets_yen != null
            || draft.monthly_saving_yen != null) && (
            <section className="card">
              <h2>入れたこと</h2>
              {draft.age != null && <div className="row">年齢　{draft.age}歳</div>}
              {jobText && <div className="row">仕事　{jobText}</div>}
              {draft.current_income_yen != null && <div className="row">年収　だいたい{manYen(draft.current_income_yen)}</div>}
              {draft.current_assets_yen != null && <div className="row">資産　だいたい{manYen(draft.current_assets_yen)}</div>}
              {draft.monthly_saving_yen != null && <div className="row">積立　月{manYen(draft.monthly_saving_yen)}</div>}
            </section>
          )}
          <button className="primary" onClick={finish}>まとめを見る</button>
          <button className="ghost" onClick={() => { setWants([]); finish(); }}>飛ばしてまとめへ</button>
        </>
      )}
      {step > 0 && <button className="back" onClick={back}>← 戻る</button>}
    </section>
  );
}
