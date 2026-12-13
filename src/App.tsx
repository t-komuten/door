import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import DocImport from "./components/DocImport";
import Onboarding from "./components/Onboarding";
import ExportDocs from "./components/ExportDocs";
import { coach } from "./lib/api";
import { assetSeries, lifePlan, projectAssets, requiredMonthlySaving } from "./lib/calc";
import { unknownAmounts } from "./lib/coachCheck";
import { APP_NAME, TABS, type TabId } from "./lib/config";
import Logo from "./components/Logo";
import { AssetChart4, ColumnChart, CompareBars, CountUp, Fold, GapChart, Legend, StackedBar } from "./components/ui";
import { manYen, numOrNull } from "./lib/format";
import { supabase } from "./lib/supabase";
import {
  SKILL_LABELS, WISH_KEYS, WISH_LABELS, type Assumptions, type Career, type CoachResult,
  type ExtractDraft, type Profile, type SalaryYear, type UserSkill, type WishKey,
} from "./lib/types";

// 本番: メールリンク認証 + Supabase保存 + 書類AI読み取り + 書類出力 + AI壁打ち。
// 数字はルール計算（calc.ts）、言葉だけAI。金額アップの提案はしない（2026-12-13決定）。
const EMPTY_PROFILE: Profile = {
  age: null, family_type: null, region: null, current_job_title: null, current_income_yen: null,
  current_assets_yen: null, monthly_saving_yen: null,
};
const YEARS = [1, 3, 5, 10];
// 生涯額はプロトタイプどおり億表記（例: 5.63億円）
const okuYen = (v: number) => v >= 1e8
  ? `${(Math.round((v / 1e8) * 100) / 100).toLocaleString("ja-JP")}億円`
  : manYen(v);

// Lucide系の線アイコン（依存を増やさずインラインSVGで）
function TabIcon({ id }: { id: TabId }) {
  const paths: Record<TabId, ReactNode> = {
    summary: (<><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4a3 3 0 0 1 6 0" /><path d="m9 14 2 2 4-4" /></>),
    future: (<><path d="m3 17 6-6 4 4 8-8" /><path d="M15 7h6v6" /></>),
    me: (<><path d="M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11Z" /><circle cx="12" cy="10" r="2.6" /></>),
    actions: (<><path d="m3 6 1.5 1.5L7 5" /><path d="M11 6h10" /><path d="m3 12 1.5 1.5L7 11" /><path d="M11 12h10" /><path d="m3 18 1.5 1.5L7 17" /><path d="M11 18h10" /></>),
    money: (<><path d="M3 7a2 2 0 0 1 2-2h13a1 1 0 0 1 1 1v2" /><path d="M3 7v10a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H5a2 2 0 0 1-2-2Z" /><circle cx="16.5" cy="14" r="1" fill="currentColor" /></>),
  };
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[id]}
    </svg>
  );
}


// 10年後の目標から1/3/5年を等比逆算する。保存時の補完と、入力前のプレビューで共通。
function backcastValues(target: number | null | undefined,
  current: number | null | undefined): Record<number, number> | null {
  if (target == null || target <= 0) return null;
  const from = current != null && current > 0 ? current : target / 2;
  return Object.fromEntries([1, 3, 5].map((y) =>
    [y, Math.round(from * Math.pow(target / from, y / 10))]));
}

// 10年後の目標から1/3/5年を等比逆算で補完。手で直した目安は上書きしない。
function backcast(a: Assumptions, profile?: Profile): Assumptions {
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


// 「試す」: 本人が数字を触って反応を見る場所。提案ではなく探索。
function TryNumbers({ profile, rate }: { profile: Profile; rate: number }) {
  const [saving, setSaving] = useState(profile.monthly_saving_yen ?? 0);
  const [r, setR] = useState(Math.round(rate * 100));
  const projected = projectAssets({
    currentIncomeYen: profile.current_income_yen ?? 0,
    currentAssetsYen: profile.current_assets_yen ?? 0,
    monthlySavingYen: saving, targetAssetsYen: 0, years: 10, annualReturnRate: r / 100,
  });
  return (
    <>
      <label>毎月の積立（試し）: {manYen(saving)}</label>
      <input type="range" min={0} max={1000000} step={10000} value={saving}
        onChange={(e) => setSaving(Number(e.target.value))} aria-label="毎月の積立（試し）" />
      <label>想定利回り（試し）: 年{r}%</label>
      <input type="range" min={0} max={10} step={1} value={r}
        onChange={(e) => setR(Number(e.target.value))} aria-label="想定利回り（試し）" />
      <p className="lead">この条件だと、10年後の資産は <strong>{manYen(projected)}</strong> の見込みです。</p>
    </>
  );
}

// 「これから」が空（10年後の年収・資産が未設定）のときの入力スタイル。
// 10年後だけを選ぶ形で聞き、1/3/5年は逆算プレビューを見せてから保存する。
// 本人は入力者ではなく承認者。書くところは後回し（2026-12-13）。
const FUTURE_INCOME_CHOICES: [string, number][] = [
  ["〜600万円", 5_000_000], ["600〜800万円", 7_000_000], ["800〜1,000万円", 9_000_000],
  ["1,000〜1,500万円", 12_000_000], ["1,500〜2,000万円", 18_000_000],
  ["2,000〜3,000万円", 25_000_000], ["3,000万円〜", 35_000_000],
];
const FUTURE_ASSET_CHOICES: [string, number][] = [
  ["〜500万円", 3_000_000], ["500〜1,000万円", 7_500_000],
  ["1,000〜3,000万円", 20_000_000], ["3,000〜5,000万円", 40_000_000],
  ["5,000万円〜1億円", 75_000_000], ["1億円〜", 120_000_000],
];

function FutureEmptyInput({ profile, onConfirm, onLater }: {
  profile: Profile;
  onConfirm: (incomeYen: number | null, assetsYen: number | null) => void;
  onLater: () => void;
}) {
  const [step, setStep] = useState(1); // 1=年収 2=資産 3=逆算プレビュー
  const [income, setIncome] = useState<number | null>(null);
  const [assets, setAssets] = useState<number | null>(null);
  const incomePath = backcastValues(income, profile.current_income_yen);
  const assetPath = backcastValues(assets, profile.current_assets_yen);

  const question = (title: string, lead: string, choices: [string, number][],
    selected: number | null, onPick: (v: number | null) => void) => (
    <>
      <h2>{title}</h2>
      <p className="lead">{lead}</p>
      <div className="choice-list">
        {choices.map(([label, value]) => (
          <button key={label} className="choice" aria-pressed={selected === value}
            onClick={() => onPick(value)}>{label}</button>
        ))}
        <button className="choice muted" aria-pressed={selected === null}
          onClick={() => onPick(null)}>決めていない</button>
      </div>
    </>
  );

  return (
    <section className="future-input">
      <p className="lead">
        10年後だけ選んでください。1年・3年・5年後は逆算で自動で埋まります。
        書くところは後回しで大丈夫です。
      </p>
      {step === 1 && question("10年後の年収は？",
        profile.current_income_yen != null
          ? `今はだいたい${manYen(profile.current_income_yen)}。10年後はどれくらいにしたいですか。`
          : "10年後はどれくらいにしたいですか。だいたいで大丈夫です。",
        FUTURE_INCOME_CHOICES, income, setIncome)}
      {step === 2 && question("10年後の資産は？",
        profile.current_assets_yen != null
          ? `今はだいたい${manYen(profile.current_assets_yen)}。10年後はどれくらいにしたいですか。`
          : "10年後はどれくらいにしたいですか。だいたいで大丈夫です。",
        FUTURE_ASSET_CHOICES, assets, setAssets)}
      {step === 3 && (
        <>
          <h2>逆算すると、こうなります</h2>
          {income == null && assets == null ? (
            <p className="lead">まだ決めていなくて大丈夫です。言葉や暮らしの要望から見ることもできます。</p>
          ) : (
            <>
              {[1, 3, 5, 10].map((y) => (
                <div key={y} className="row">
                  <strong>{y}年後</strong>
                  {income != null && `　年収 ${manYen(y === 10 ? income : incomePath?.[y])}`}
                  {assets != null && `　資産 ${manYen(y === 10 ? assets : assetPath?.[y])}`}
                </div>
              ))}
              <p className="lead">途中の目安は、あとから数字で直せます。</p>
            </>
          )}
        </>
      )}
      <div className="future-nav">
        {step > 1 && (
          <button className="onboarding-back" onClick={() => setStep(step - 1)}>← 戻る</button>
        )}
        {step < 3 ? (
          <button className="primary future-next" onClick={() => setStep(step + 1)}>
            次へ（{step === 1 ? "10年後の資産" : "逆算を見る"}）
          </button>
        ) : income == null && assets == null ? (
          <button className="primary future-next" onClick={onLater}>あとで決める</button>
        ) : (
          <button className="primary future-next" onClick={() => onConfirm(income, assets)}>
            この10年後で決める
          </button>
        )}
      </div>
      {step < 3 && (
        <button className="future-later" onClick={onLater}>
          あとで決める（言葉や暮らしの要望から見る）
        </button>
      )}
    </section>
  );
}

export default function App() {
  const [tab, setTab] = useState<TabId>("summary");
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState("");
  const [profile, setProfile] = useState<Profile>(EMPTY_PROFILE);
  const [careers, setCareers] = useState<Career[]>([]);
  const [skills, setSkills] = useState<UserSkill[]>([]);
  const [salary, setSalary] = useState<SalaryYear[]>([]);
  const [assump, setAssump] = useState<Assumptions>({});
  const [planId, setPlanId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [coachResult, setCoachResult] = useState<CoachResult | null>(null);
  const [coachBusy, setCoachBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  // 「これから」が空でも、あとで決めるを選んだらこのセッションは従来表示
  const [futureShowFull, setFutureShowFull] = useState(false);
  const [onbStep, setOnbStep] = useState(1);
  const [savedProfile, setSavedProfile] = useState<Profile>(EMPTY_PROFILE);

  useEffect(() => {
    if (!supabase) { setReady(true); return; }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true); });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const load = useCallback(async () => {
    if (!supabase || !session) return;
    const uid = session.user.id;
    const [p, c, s, sal, pl] = await Promise.all([
      supabase.from("profiles").select("*").eq("user_id", uid).maybeSingle(),
      supabase.from("careers").select("*").eq("user_id", uid).order("sort_order"),
      supabase.from("user_skills").select("*").eq("user_id", uid),
      supabase.from("salary_history").select("*").eq("user_id", uid).order("year"),
      supabase.from("plans").select("*").eq("user_id", uid)
        .order("computed_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (p.data) { const pr = { ...EMPTY_PROFILE, ...p.data }; setProfile(pr); setSavedProfile(pr); }
    if (c.data) setCareers(c.data.map((x) => ({ ...x, achievements: x.achievements ?? [] })));
    if (s.data) setSkills(s.data);
    if (sal.data) setSalary(sal.data);
    if (pl.data) { setPlanId(pl.data.id); setAssump(pl.data.assumptions ?? {}); }
    setLoaded(true);
  }, [session]);
  useEffect(() => { load(); }, [load]);
  // 初回（プロフィール未入力・入口未完了）は挨拶から。いきなり「まとめ」の0円を見せない。
  useEffect(() => {
    if (!session || !loaded) return;
    const empty = profile.age == null && !profile.current_job_title
      && profile.current_income_yen == null && profile.current_assets_yen == null
      && profile.monthly_saving_yen == null;
    if (empty && !assump.onboarded) { setOnbStep(1); setShowOnboarding(true); }
  }, [session, loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const say = (text: string, error = false) => setMsg({ text, error });

  async function sendLink() {
    if (!supabase || !email.trim()) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: window.location.href.split("#")[0] },
    });
    setBusy(false);
    say(error ? `送れませんでした: ${error.message}`
      : "ログイン用のリンクをメールに送りました。リンクを開くと戻ってきます。", !!error);
  }

  async function saveProfile(next: Profile = profile) {
    if (!supabase || !session) return;
    setBusy(true);
    const { error } = await supabase.from("profiles").upsert({
      user_id: session.user.id, ...next, updated_at: new Date().toISOString(),
    });
    setBusy(false);
    if (!error) setSavedProfile(next);
    say(error ? `保存できませんでした: ${error.message}` : "保存しました。", !!error);
  }
  const profileDirty = JSON.stringify(profile) !== JSON.stringify(savedProfile);

  async function saveAssump(next: Assumptions) {
    if (!supabase || !session) return;
    setAssump(next);
    const row = {
      user_id: session.user.id, target_years: 10,
      target_assets_yen: next.targetAssetsYen ?? null,
      required_income_yen: next.targetIncomeYen ?? null,
      assumptions: next, computed_at: new Date().toISOString(),
    };
    const q = planId
      ? supabase.from("plans").update(row).eq("id", planId)
      : supabase.from("plans").insert(row).select("id").single();
    const { data, error } = await q;
    if (!planId && data) setPlanId((data as { id: string }).id);
    say(error ? `保存できませんでした: ${error.message}` : "保存しました。", !!error);
  }

  // AI下書きの承認 → 通常保存。承認するまで何も入らない。
  async function approveDraft(draft: ExtractDraft) {
    if (!supabase || !session) return;
    const uid = session.user.id;
    setBusy(true);
    try {
      if (draft.kind === "resume") {
        const base = careers.length;
        if (draft.careers?.length) {
          const { error } = await supabase.from("careers").insert(
            draft.careers.map((c, i) => ({
              user_id: uid, company_name: c.company_name, title: c.title,
              start_ym: c.start_ym, end_ym: c.end_ym, summary: c.summary,
              achievements: c.achievements ?? [], sort_order: base + i,
            })));
          if (error) throw error;
        }
        if (draft.skills?.length) {
          const { error } = await supabase.from("user_skills").insert(
            draft.skills.map((s) => ({
              user_id: uid, category_code: s.category_code, note: s.note, source: "ai_draft",
            })));
          if (error) throw error;
        }
        if (draft.current_job_title) {
          const next = { ...profile, current_job_title: draft.current_job_title };
          setProfile(next);
          await supabase.from("profiles").upsert({
            user_id: uid, ...next, updated_at: new Date().toISOString(),
          });
        }
      } else {
        const year = draft.kind === "withholding"
          ? draft.year
          : draft.period_ym ? Number(draft.period_ym.slice(0, 4)) : null;
        if (year) {
          const annual = draft.kind === "payslip";
          const mul = annual ? 12 : 1;
          const { error } = await supabase.from("salary_history").upsert({
            user_id: uid, year,
            gross_yen: draft.gross_yen != null ? draft.gross_yen * mul : null,
            social_insurance_yen: draft.social_insurance_yen != null ? draft.social_insurance_yen * mul : null,
            tax_yen: draft.tax_yen != null ? draft.tax_yen * mul : null,
            take_home_yen: draft.take_home_yen != null ? draft.take_home_yen * mul : null,
            source: annual ? "ai_payslip_estimate" : "ai_withholding",
          }, { onConflict: "user_id,year" });
          if (error) throw error;
          if (annual && draft.annual_estimate) {
            const next = { ...profile, current_income_yen: draft.annual_estimate.gross_yen };
            setProfile(next);
            await supabase.from("profiles").upsert({
              user_id: uid, ...next, updated_at: new Date().toISOString(),
            });
          }
        }
      }
      await load();
      say("取り込みました。あとから直せます。");
    } catch (e) {
      say(`取り込めませんでした: ${e instanceof Error ? e.message : e}`, true);
    } finally { setBusy(false); }
  }

  async function deleteRow(table: string, id?: string) {
    if (!supabase || !id) return;
    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) say(`消せませんでした: ${error.message}`, true);
    else { await load(); say("消しました。"); }
  }

  // ルール計算（数字はここでだけ作る）
  const calc = useMemo(() => {
    const input = {
      currentIncomeYen: profile.current_income_yen ?? 0,
      currentAssetsYen: profile.current_assets_yen ?? 0,
      monthlySavingYen: profile.monthly_saving_yen ?? 0,
      targetAssetsYen: assump.targetAssetsYen ?? null,
      years: 10,
      annualReturnRate: assump.annualReturnRate ?? 0.05,
    };
    const projected = projectAssets({ ...input, targetAssetsYen: input.targetAssetsYen ?? 0 });
    return {
      input, projected,
      assetGap: input.targetAssetsYen != null
        ? Math.max(0, input.targetAssetsYen - projected) : null,
      requiredMonthly: input.targetAssetsYen != null
        ? requiredMonthlySaving({ ...input, targetAssetsYen: input.targetAssetsYen }) : null,
      incomeGap: Math.max(0, (assump.targetIncomeYen ?? 0) - input.currentIncomeYen),
      timeline: YEARS.map((y) => ({
        years: y,
        assets: projectAssets({ ...input, targetAssetsYen: input.targetAssetsYen ?? 0, years: y }),
        milestone: assump.milestones?.[String(y)],
      })),
    };
  }, [profile, assump]);

  const decisions = assump.decisions ?? {};
  const coachWords: Record<string, string> = {
    ...(assump.scene ? { scene: assump.scene } : {}),
    ...(assump.story?.origin ? { origin: assump.story.origin } : {}),
    ...(decisions.earn ? { decision_earn: decisions.earn } : {}),
    ...(decisions.use ? { decision_use: decisions.use } : {}),
    ...(decisions.time ? { decision_time: decisions.time } : {}),
    ...(decisions.goal ? { decision_goal: decisions.goal } : {}),
  };
  const coachNumbers: Record<string, number> = {
    current_income_yen: calc.input.currentIncomeYen,
    target_income_yen: assump.targetIncomeYen ?? 0,
    income_gap_yen: calc.incomeGap,
    current_assets_yen: calc.input.currentAssetsYen,
    target_assets_yen: calc.input.targetAssetsYen ?? 0,
    projected_assets_10y_yen: calc.projected,
    asset_gap_yen: calc.assetGap ?? 0,
    monthly_saving_yen: calc.input.monthlySavingYen,
  };

  async function runCoach() {
    setCoachBusy(true); setMsg(null);
    try {
      const result = await coach(coachNumbers, coachWords);
      const all = [result.mirror, ...result.questions, result.next_step_words].join("\n");
      if (unknownAmounts(all, Object.values(coachNumbers)).length > 0)
        say("AIの言葉に計算と違う金額が混ざっていたため、表示を止めました。もう一度試してください。", true);
      else setCoachResult(result);
    } catch (e) {
      say(e instanceof Error ? e.message : "壁打ちで止まりました。", true);
    } finally { setCoachBusy(false); }
  }

  const hasNumbers = profile.current_income_yen != null
    || profile.current_assets_yen != null || profile.monthly_saving_yen != null;
  const hasProjection = profile.current_assets_yen != null || profile.monthly_saving_yen != null;
  // 「まとめ」の映し返し用。入力した事実だけを並べる（結論の数字は後ろに置く）。
  const factRows: [string, string][] = [
    ...(profile.age != null ? [["年齢", `${profile.age}歳`] as [string, string]] : []),
    ...(profile.current_job_title ? [["今の仕事・役割", profile.current_job_title] as [string, string]] : []),
    ...(profile.current_income_yen != null ? [["年収", manYen(profile.current_income_yen)] as [string, string]] : []),
    ...(profile.current_assets_yen != null ? [["今の資産", manYen(profile.current_assets_yen)] as [string, string]] : []),
    ...(profile.monthly_saving_yen != null ? [["毎月の積立", manYen(profile.monthly_saving_yen)] as [string, string]] : []),
  ];

  async function finishOnboarding(result: { profile: Profile; patch: Partial<Assumptions> }) {
    setProfile(result.profile);
    setShowOnboarding(false);
    setTab("summary");
    await saveProfile(result.profile);
    await saveAssump({ ...assump, ...result.patch });
  }

  // スキル14チップの付け外し（いまの私）
  async function toggleSkill(code: string) {
    if (!supabase || !session) return;
    const existing = skills.find((sk) => sk.category_code === code);
    if (existing) { await deleteRow("user_skills", existing.id); return; }
    const { error } = await supabase.from("user_skills").insert({
      user_id: session.user.id, category_code: code, note: null, source: "manual",
    });
    if (error) say(`入れられませんでした: ${error.message}`, true);
    else await load();
  }
  // 願い n/6 の付け外し（いまの私）
  function toggleWish(key: WishKey) {
    const label = WISH_LABELS[key];
    const cur = assump.wants ?? [];
    const has = cur.includes(label);
    saveAssump({
      ...assump,
      wants: has ? cur.filter((w) => w !== label) : [...cur, label],
      wantDetails: {
        ...assump.wantDetails,
        [key]: { ...assump.wantDetails?.[key], choice: has ? "決めていない" : "ある" },
      },
    });
  }

  const plan = lifePlan({
    age: profile.age, monthlyLivingYen: assump.monthlyLivingYen,
    pensionMonthlyYen: assump.pensionMonthlyYen, spouseIncomeYen: assump.spouseIncomeYen, wishes: assump.wantDetails,
  });
  const wd = assump.wantDetails ?? {};
  const core = [
    profile.age != null || !!profile.family_type || !!profile.region || !!profile.current_job_title,
    (assump.monthlyLivingYen ?? 0) > 0,
    !!wd.house?.choice,
    !!wd.car?.choice || !!wd.travel?.choice,
    !!wd.education?.choice,
    !!wd.oldage?.choice || !!wd.big?.choice,
  ];
  const detail = [
    !!profile.current_job_title, skills.length > 0, salary.length > 0,
    assump.targetIncomeYen != null, !!assump.scene,
    (assump.pensionMonthlyYen ?? 0) > 0 || (assump.spouseIncomeYen ?? 0) > 0,
    !!assump.milestones && Object.keys(assump.milestones).length > 0,
    !!(assump.story?.origin || assump.story?.now || assump.story?.next || assump.story?.tenYears),
  ];
  const precision = {
    label: !core.every(Boolean) ? "ざっくり"
      : detail.filter(Boolean).length >= 5 ? "精密" : "標準",
    filled: core.filter(Boolean).length, total: 6,
  };
  const requiredIncome = assump.targetIncomeYen ?? plan.requiredIncomeYen;
  const emptyGuide = (
    <section className="card guide">
      <img className="scene-img" src="./illustrations/summary-stairs-v2.png" alt="" />
      <h2>まだ数字が入っていません</h2>
      <p className="lead">選ぶだけの入口から始めると、ここに結論が出ます。分からないところは飛ばせます。</p>
      <button className="primary" onClick={() => { setOnbStep(1); setShowOnboarding(true); }}>入口から始める</button>
      <button className="ghost" onClick={() => setTab("me")}>いまの私で入れる</button>
    </section>
  );

  const numField = (
    label: string, value: number | null | undefined, onChange: (v: number | null) => void,
  ) => (
    <>
      <label>{label}</label>
      <input inputMode="numeric" defaultValue={value ?? ""} key={String(value ?? "")}
        onBlur={(e) => onChange(numOrNull(e.target.value))} />
    </>
  );

  return (
    <div className="shell">
      <header>
        <div className="header-row">
          <span className="brand">
            <span className="brand-tile"><Logo size={22} /></span>
            <span className="name">{APP_NAME}</span>
          </span>
          <span className="header-progress" aria-hidden>
            <span style={{ width: `${session && showOnboarding ? (onbStep / 14) * 100 : 100}%` }} />
          </span>
          <span className="header-tab">
            {session && showOnboarding
              ? (onbStep >= 14 ? "まとめ" : `${onbStep} / 14`)
              : session ? TABS.find((t) => t.id === tab)?.label : ""}
          </span>
        </div>
        {session && (
          <div className="header-sub">
            {showOnboarding
              ? (onbStep > 0 && onbStep < 14
                ? <button className="header-link" onClick={() => setOnbStep(14)}>結果を見る</button>
                : <span />)
              : <button className="header-link" onClick={() => { setOnbStep(1); setShowOnboarding(true); }}>入力に戻る</button>}
            <span className="header-precision">
              精度 {precision.label}
              <button className="header-logout" onClick={() => supabase?.auth.signOut()}>ログアウト</button>
            </span>
          </div>
        )}
      </header>
      <main>
        {!ready ? <p className="lead">読み込んでいます…</p>
        : !supabase ? <p className="lead">接続設定が入っていません。</p>
        : !session ? (
          <>
            <div className="hero-logo"><Logo size={82} /></div>
            <h1>人生の計画から、キャリアを設計する。</h1>
            <p className="lead">メールアドレスを入れると、ログイン用のリンクが届きます。パスワードは要りません。</p>
            <label htmlFor="email">メールアドレス</label>
            <input id="email" type="email" autoComplete="email" value={email}
              onChange={(e) => setEmail(e.target.value)} />
            <button className="primary" disabled={busy || !email.trim()} onClick={sendLink}>
              ログインリンクを送る
            </button>
          </>
        ) : showOnboarding ? (
          <Onboarding initial={profile} initialAssump={assump} onFinish={finishOnboarding} step={onbStep} onStepChange={setOnbStep} />
        ) : tab === "summary" ? (
          <>
            {!hasNumbers ? emptyGuide : (
              <>
                <section className="greeting-card">
                  <img className="scene-img" src="./illustrations/summary-stairs-v2.png" alt="" />
                  <p className="greeting-text">
                    <strong>おつかれさま、まとめができました。</strong>
                    あなたの暮らしから逆算した、必要な年収と今との差、最初の一手をまとめました。
                    もっと詳しく見たくなったら、下のタブからどうぞ。
                  </p>
                </section>
                {requiredIncome != null && (
                  <section className="card hero-panel">
                    <p className="hero-label">◎ 必要な年収（概算）</p>
                    <p className="hero-value">
                      <CountUp value={requiredIncome} format={manYen} />
                    </p>
                    <p className="lead">
                      {plan.lifetimeYen > 0
                        ? <>生涯に必要なお金 {okuYen(plan.lifetimeYen)} から逆算</>
                        : <>置いた目標から逆算</>}
                    </p>
                    <button className="hero-button" onClick={() => setTab("money")}>
                      なぜこの金額？お金の内訳を見る →
                    </button>
                  </section>
                )}
                <section className="card">
                  <h2>年収の差・10年後の資産の差</h2>
                  <p className="lead">
                    {hasProjection
                      ? <>今のペースだと、10年後の資産は <strong>{manYen(calc.projected)}</strong> の見込みです。</>
                      : <>資産や積立を入れると、10年後の見込みが出ます。</>}
                    {calc.assetGap != null && calc.input.targetAssetsYen != null
                      ? <> 目標との差は下のとおりです。この差をどう埋めるかは、あなたが決めることです。</>
                      : hasProjection
                        ? <> 目標を「これから」で置くと、差が見えるようになります。</>
                        : null}
                  </p>
                  {requiredIncome != null && profile.current_income_yen != null && (
                    <GapChart title="年収の差"
                      projected={profile.current_income_yen} target={requiredIncome}
                      projectedText={manYen(profile.current_income_yen)}
                      targetText={manYen(requiredIncome)}
                      gapText={manYen(Math.max(0, requiredIncome - profile.current_income_yen))}
                      projectedLabel="今の年収" targetLabel="必要な年収" />
                  )}
                  {hasProjection && (
                    <GapChart title="10年後の資産の差"
                      projected={calc.projected} target={calc.input.targetAssetsYen}
                      projectedText={manYen(calc.projected)}
                      targetText={calc.input.targetAssetsYen != null
                        ? manYen(calc.input.targetAssetsYen) : undefined}
                      gapText={calc.assetGap != null ? manYen(calc.assetGap) : undefined}
                      projectedLabel="今のペース" targetLabel="目標資産"
                      onSetTarget={() => setTab("future")} />
                  )}
                </section>
                <section className="card first-step">
                  <h2>最初の一手{assump.decideFirst ? " — あなたが決めた今月やること" : ""}</h2>
                  <p className="headline">
                    {assump.decideFirst
                      || (profile.current_income_yen == null
                        ? "今の年収を選ぶこと。ここが入ると、差も逆算も全部動き出します。"
                        : "今月やることを、自分の言葉で1つ決めること。")}
                  </p>
                  <button className="ghost" onClick={() => setTab("actions")}>
                    {assump.decideFirst ? "「やること」で見直す・変える" : "「やること」で決める"}
                  </button>
                </section>
              </>
            )}
            <Legend />
            <Fold title="4つの方向" role="view"
              supplement="差をどう埋めるか、4つの方向で考えます。書くのは「やること」です。">
              {([
                ["earn", "稼ぎ方", "何で稼ぐ？今の仕事で上げる、副業で作る、事業で持つ？"],
                ["use", "使い方", "何に使う？大事にしたいことに、ちゃんと回っている？"],
                ["time", "時間のかけ方", "時間をどこに置く？学ぶ、働く、休むの配分は？"],
                ["goal", "目標の置き方", "目標そのものは合っている？時期や大きさを変える手もある。"],
              ] as const).map(([key, label, question]) => (
                <div key={key} className="row">
                  <strong>{label}</strong>
                  <div className="lead">{question}</div>
                  {decisions[key]
                    ? <div>決めたこと: {decisions[key]}</div>
                    : <button className="mini" onClick={() => setTab("actions")}>やることで書く</button>}
                </div>
              ))}
            </Fold>
            {hasNumbers && (
              <section className="card">
                <h2>AIに壁打ちする</h2>
                <p className="lead">
                  数字と、あなたが書いた言葉を材料に、AIが映し返して問いを返します。
                  送る材料は下のとおりです（Google Gemini API）。
                </p>
                <div className="chips">
                  {profile.current_income_yen != null && <span className="chip static">年収 {manYen(profile.current_income_yen)}</span>}
                  {calc.assetGap != null && <span className="chip static">資産の差 {manYen(calc.assetGap)}</span>}
                  {Object.keys(coachWords).map((k) => (
                    <span key={k} className="chip static">{{
                      scene: "10年後の場面", origin: "設計の原点",
                      decision_earn: "決めたこと（稼ぎ方）", decision_use: "決めたこと（使い方）",
                      decision_time: "決めたこと（時間のかけ方）", decision_goal: "決めたこと（目標の置き方）",
                    }[k] ?? k}</span>
                  ))}
                </div>
                <button className="primary" disabled={coachBusy} onClick={runCoach}>
                  {coachBusy ? "考えています…" : "壁打ちする"}
                </button>
                {coachResult && (
                  <div className="draft">
                    <p>{coachResult.mirror}</p>
                    <ul>{coachResult.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
                    <p><strong>{coachResult.next_step_words}</strong></p>
                    {coachResult.caution && <p className="note">{coachResult.caution}</p>}
                  </div>
                )}
              </section>
            )}
          </>
        ) : tab === "future" ? (
          <>
            <div className="tab-heading"><h1>これから</h1></div>
            {assump.targetIncomeYen == null && assump.targetAssetsYen == null
              && !futureShowFull ? (
              <FutureEmptyInput profile={profile}
                onLater={() => setFutureShowFull(true)}
                onConfirm={(incomeYen, assetsYen) => saveAssump(backcast({
                  ...assump,
                  targetIncomeYen: incomeYen ?? undefined,
                  targetAssetsYen: assetsYen ?? undefined,
                }, profile))} />
            ) : (
            <>
            <Legend />
            <p className="lead">10年後を言葉で描いて、数字の目標を置きます。書いた言葉は「まとめ」と壁打ちに出ます。</p>
            <section className="card">
              <h2>言葉で描く10年後</h2>
              {assump.scene
                ? <p className="headline">{assump.scene}</p>
                : <p className="lead">下の「10年後の場面」に書くと、ここに大きく出ます。</p>}
              <div className="chips">
                {(assump.wants ?? []).map((w) => <span key={w} className="chip static">{w}</span>)}
                {assump.targetIncomeYen != null && <span className="chip static">年収の目標 {manYen(assump.targetIncomeYen)}</span>}
                {assump.targetAssetsYen != null && <span className="chip static">資産の目標 {manYen(assump.targetAssetsYen)}</span>}
                {skills.slice(0, 3).map((sk) => (
                  <span key={sk.id} className="chip static">{SKILL_LABELS[sk.category_code] ?? sk.category_code}</span>
                ))}
              </div>
            </section>
            <Fold title="物語を書く" role="edit" supplement="書いた言葉は「まとめ」と壁打ちの材料になります。" defaultOpen>
              <label>10年後の場面（「まとめ」の冒頭と壁打ちに出ます）</label>
              <textarea rows={3} defaultValue={assump.scene ?? ""} key={assump.scene ?? ""}
                placeholder="例：朝、庭のある家でコーヒーを飲んでから仕事を始める"
                onBlur={(e) => saveAssump({ ...assump, scene: e.target.value })} />
              <label>設計の原点（なぜやるのか。壁打ちの材料になります）</label>
              <textarea rows={3} defaultValue={assump.story?.origin ?? ""} key={assump.story?.origin ?? ""}
                onBlur={(e) => saveAssump({ ...assump, story: { ...assump.story, origin: e.target.value } })} />
              <label>いま（現在地の物語。下の時間軸に並びます）</label>
              <textarea rows={2} defaultValue={assump.story?.now ?? ""} key={assump.story?.now ?? ""}
                onBlur={(e) => saveAssump({ ...assump, story: { ...assump.story, now: e.target.value } })} />
              <label>次の一歩（1〜3年の物語。下の時間軸に並びます）</label>
              <textarea rows={2} defaultValue={assump.story?.next ?? ""} key={assump.story?.next ?? ""}
                onBlur={(e) => saveAssump({ ...assump, story: { ...assump.story, next: e.target.value } })} />
              <label>10年後（到達点の物語。下の時間軸に並びます）</label>
              <textarea rows={2} defaultValue={assump.story?.tenYears ?? ""} key={assump.story?.tenYears ?? ""}
                onBlur={(e) => saveAssump({ ...assump, story: { ...assump.story, tenYears: e.target.value } })} />
            </Fold>
            <Fold title="暮らしの要望" role="edit" supplement="家・旅行・教育・車・老後。決めていないものは、そのままで大丈夫です。">
              {([
                ["house", "家", ["買いたい", "買わない", "決めていない"]],
                ["car", "車", ["持ちたい", "持たない", "決めていない"]],
                ["travel", "旅行", ["年1回は行きたい", "たまにでいい", "決めていない"]],
                ["education", "子どもの教育", ["しっかりかけたい", "ほどほどに", "決めていない"]],
                ["oldage", "老後の暮らし", ["ゆとりを持ちたい", "質素でいい", "決めていない"]],
                ["big", "大きなやりたいこと", ["ある", "今はない", "決めていない"]],
              ] as const).map(([key, label, choices]) => (
                <div key={key}>
                  <label>{label}</label>
                  <div className="chips">
                    {choices.map((c) => (
                      <button key={c} className="chip"
                        aria-pressed={assump.wantDetails?.[key]?.choice === c}
                        onClick={() => saveAssump({ ...assump, wantDetails: {
                          ...assump.wantDetails,
                          [key]: { ...assump.wantDetails?.[key], choice: c },
                        } })}>{c}</button>
                    ))}
                    <button className="chip"
                      aria-pressed={assump.wantDetails?.[key]?.choice === "どれも違う"}
                      onClick={() => saveAssump({ ...assump, wantDetails: {
                        ...assump.wantDetails,
                        [key]: { ...assump.wantDetails?.[key], choice: "どれも違う" },
                      } })}>どれも違う</button>
                  </div>
                  <div className="chips">
                    {["1年以内", "3年以内", "5年以内", "10年以内", "決めていない"].map((t) => (
                      <button key={t} className="chip"
                        aria-pressed={assump.wantDetails?.[key]?.timing === t}
                        onClick={() => saveAssump({ ...assump, wantDetails: {
                          ...assump.wantDetails,
                          [key]: { ...assump.wantDetails?.[key], timing: t },
                        } })}>{t}</button>
                    ))}
                  </div>
                  {numField(`${label}の予算（円）`, assump.wantDetails?.[key]?.budgetYen,
                    (v) => saveAssump({ ...assump, wantDetails: {
                      ...assump.wantDetails,
                      [key]: { ...assump.wantDetails?.[key], budgetYen: v ?? undefined },
                    } }))}
                  <input placeholder="一言（任意）" defaultValue={assump.wantDetails?.[key]?.note ?? ""}
                    key={assump.wantDetails?.[key]?.note ?? ""}
                    onBlur={(e) => saveAssump({ ...assump, wantDetails: {
                      ...assump.wantDetails,
                      [key]: { ...assump.wantDetails?.[key], note: e.target.value },
                    } })} />
                </div>
              ))}
            </Fold>
            <Fold title="数字の目標と途中の目安" role="edit"
              supplement="10年後を入れると、1年・3年・5年後は等比で自動で埋まります。手で直したところは、そのまま残ります。"
              defaultOpen>
              {numField("10年後の年収目標（円）", assump.targetIncomeYen,
                (v) => saveAssump(backcast({ ...assump, targetIncomeYen: v ?? undefined }, profile)))}
              {numField("10年後の資産目標（円）", assump.targetAssetsYen,
                (v) => saveAssump(backcast({ ...assump, targetAssetsYen: v ?? undefined }, profile)))}
              {YEARS.filter((y) => y < 10).map((y) => (
                <div key={y}>
                  {numField(`${y}年後の年収目標（円）`, assump.milestones?.[String(y)]?.incomeYen,
                    (v) => saveAssump({ ...assump,
                      milestones: { ...assump.milestones,
                        [String(y)]: { ...assump.milestones?.[String(y)], incomeYen: v ?? undefined } },
                      milestonesManual: { ...assump.milestonesManual,
                        [String(y)]: { ...assump.milestonesManual?.[String(y)], income: true } },
                    }))}
                  {numField(`${y}年後の資産目標（円）`, assump.milestones?.[String(y)]?.assetsYen,
                    (v) => saveAssump({ ...assump,
                      milestones: { ...assump.milestones,
                        [String(y)]: { ...assump.milestones?.[String(y)], assetsYen: v ?? undefined } },
                      milestonesManual: { ...assump.milestonesManual,
                        [String(y)]: { ...assump.milestonesManual?.[String(y)], assets: true } },
                    }))}
                </div>
              ))}
            </Fold>
            <section className="card">
              <h2>時間軸と物語</h2>
              {assump.targetIncomeYen != null && profile.current_income_yen != null && (
                <>
                  <h3>年収の道</h3>
                  <ColumnChart
                    caption={`現在 ${manYen(profile.current_income_yen)} → 10年後 ${manYen(assump.targetIncomeYen)}`}
                    items={[
                      { label: "現在", value: profile.current_income_yen, text: manYen(profile.current_income_yen) },
                      ...YEARS.map((y) => {
                        const v = y === 10 ? assump.targetIncomeYen
                          : assump.milestones?.[String(y)]?.incomeYen;
                        return { label: `${y}年後`, value: v ?? 0, text: manYen(v) };
                      }),
                    ]} />
                </>
              )}
              {hasProjection && (
                <>
                  <h3>資産の増え方</h3>
                  <AssetChart4
                    plan={assetSeries(
                      { currentAssetsYen: calc.input.currentAssetsYen,
                        monthlySavingYen: calc.input.monthlySavingYen,
                        annualReturnRate: calc.input.annualReturnRate },
                      () => calc.input.monthlySavingYen)}
                    staged={assetSeries(
                      { currentAssetsYen: calc.input.currentAssetsYen,
                        monthlySavingYen: calc.input.monthlySavingYen,
                        annualReturnRate: calc.input.annualReturnRate },
                      (y) => calc.input.monthlySavingYen
                        * (y <= 3 ? 1 : y <= 6 ? 2 : 3.5))}
                    targetPace={calc.requiredMonthly != null ? assetSeries(
                      { currentAssetsYen: calc.input.currentAssetsYen,
                        monthlySavingYen: calc.requiredMonthly,
                        annualReturnRate: calc.input.annualReturnRate },
                      () => calc.requiredMonthly ?? 0) : undefined}
                    target={calc.input.targetAssetsYen}
                    targetText={calc.input.targetAssetsYen != null
                      ? manYen(calc.input.targetAssetsYen) : undefined} />
                  <Fold title="到達の詳細" role="view"
                    supplement="今のペースだけの見え方です。">
                    <CompareBars items={[
                      { label: "今のペース", value: calc.projected,
                        text: manYen(calc.projected), tone: "current" as const },
                      ...(calc.input.targetAssetsYen != null ? [{
                        label: "目標資産", value: calc.input.targetAssetsYen,
                        text: manYen(calc.input.targetAssetsYen), tone: "target" as const,
                      }] : []),
                    ]} />
                  </Fold>
                  <CompareBars items={[
                    { label: "今のペース", value: calc.projected,
                      text: manYen(calc.projected), tone: "current" as const },
                    ...(calc.input.targetAssetsYen != null ? [{
                      label: "目標資産", value: calc.input.targetAssetsYen,
                      text: manYen(calc.input.targetAssetsYen), tone: "target" as const,
                    }] : []),
                  ]} />
                </>
              )}
              {calc.timeline.map((t) => (
                <div key={t.years} className="row">
                  <strong>{t.years}年後</strong>
                  {t.milestone?.incomeYen ? `　年収 ${manYen(t.milestone.incomeYen)}` : ""}
                  {t.milestone?.assetsYen ? `　資産 ${manYen(t.milestone.assetsYen)}` : ""}
                  {t.years === 1 && assump.story?.now && <div className="lead">{assump.story.now}</div>}
                  {t.years === 3 && assump.story?.next && <div className="lead">{assump.story.next}</div>}
                  {t.years === 10 && assump.story?.tenYears && <div className="lead">{assump.story.tenYears}</div>}
                </div>
              ))}
            </section>
            </>
            )}
          </>
        ) : tab === "me" ? (
          <>
            <div className="tab-heading"><h1>いまの私</h1></div>
            <Legend />
            <section className="card">
              <h2>登録の状況 {[
                factRows.length > 0, careers.length > 0, skills.length > 0, salary.length > 0,
              ].filter(Boolean).length}/4</h2>
              <div className="chips">
                <span className="chip static">プロフィール {profileDirty ? "未保存の変更あり" : factRows.length ? "登録済み" : "まだ"}</span>
                <span className="chip static">経歴 {careers.length}件</span>
                <span className="chip static">スキル {skills.length}件</span>
                <span className="chip static">収入の記録 {salary.length}年分</span>
                <span className="chip static">精度：{precision.label}</span>
              </div>
              <p className="lead">分かる範囲で大丈夫です。あとから直せます。</p>
              {profileDirty && (
                <div className="profile-save">
                  <span>プロフィールに未保存の変更があります</span>
                  <button className="primary" disabled={busy} onClick={() => saveProfile()}>
                    保存する
                  </button>
                </div>
              )}
            </section>
            <Fold title={`願い（${WISH_KEYS.filter((k) => (assump.wants ?? []).includes(WISH_LABELS[k])).length}/6）`}
              role="edit" supplement="大事にしたいことを選ぶと、生涯の内訳に効きます。時期と予算は「これから」で直せます。">
              <div className="chips">
                {WISH_KEYS.map((k) => (
                  <button key={k} className="chip"
                    aria-pressed={(assump.wants ?? []).includes(WISH_LABELS[k])}
                    onClick={() => toggleWish(k)}>{WISH_LABELS[k]}</button>
                ))}
              </div>
            </Fold>
            <Fold title={`スキルを選ぶ（${skills.length}件）`} role="edit"
              supplement="誰にでも使える汎用カテゴリです。タップで付け外しできます。">
              <div className="chips">
                {Object.entries(SKILL_LABELS).filter(([code]) => code !== "other").map(([code, label]) => (
                  <button key={code} className="chip"
                    aria-pressed={skills.some((sk) => sk.category_code === code)}
                    onClick={() => toggleSkill(code)}>{label}</button>
                ))}
              </div>
            </Fold>
            <Fold title="プロフィール" role="edit" supplement="年齢・仕事・年収・資産・積立。保存ボタンで確定します。" defaultOpen>
              <label>年齢</label>
              <div className="age-row small">
                <button className="stepper" aria-label="1歳下げる"
                  onClick={() => setProfile({ ...profile, age: Math.max(18, (profile.age ?? 35) - 1) })}>−</button>
                <div className="age-value">{profile.age ?? "—"}<span>歳</span></div>
                <button className="stepper" aria-label="1歳上げる"
                  onClick={() => setProfile({ ...profile, age: Math.min(85, (profile.age ?? 35) + 1) })}>＋</button>
              </div>
              <input type="range" min={18} max={85} value={profile.age ?? 35} aria-label="年齢"
                onChange={(e) => setProfile({ ...profile, age: Number(e.target.value) })} />
              <label>家族構成</label>
              <div className="chips">
                {["単身", "夫婦のみ", "夫婦＋子1人", "夫婦＋子2人", "夫婦＋子3人以上", "決めていない"].map((f) => (
                  <button key={f} className="chip" aria-pressed={profile.family_type === f}
                    onClick={() => setProfile({ ...profile, family_type: f })}>{f}</button>
                ))}
              </div>
              <label>住む地域</label>
              <div className="chips">
                {["東京都心", "首都圏（東京近郊）", "地方都市", "地方・郊外", "決めていない"].map((r) => (
                  <button key={r} className="chip" aria-pressed={profile.region === r}
                    onClick={() => setProfile({ ...profile, region: r })}>{r}</button>
                ))}
              </div>
              <label>今の仕事・役割</label>
              <input value={profile.current_job_title ?? ""}
                onChange={(e) => setProfile({ ...profile, current_job_title: e.target.value })} />
              {numField("年収（円）", profile.current_income_yen,
                (v) => setProfile({ ...profile, current_income_yen: v }))}
              {numField("今の資産（円）", profile.current_assets_yen,
                (v) => setProfile({ ...profile, current_assets_yen: v }))}
              {numField("毎月の積立（円）", profile.monthly_saving_yen,
                (v) => setProfile({ ...profile, monthly_saving_yen: v }))}
              <div className="profile-save">
                {profileDirty && <span>未保存の変更があります</span>}
                <button className="primary" disabled={busy || !profileDirty} onClick={() => saveProfile()}>
                  {profileDirty ? "保存する" : "保存済み"}
                </button>
              </div>
              <button className="ghost" onClick={() => { setOnbStep(1); setShowOnboarding(true); }}>入口の質問をもう一度</button>
            </Fold>
            <Fold title="書類から入れる" role="edit"
              supplement="選ぶ → 読み取る → 確認。承認するまで何も入りません。">
              <DocImport onApprove={approveDraft} busy={busy} />
            </Fold>
            <Fold title={`経歴（${careers.length}件）`} role="view"
              supplement={careers.length ? "書類を取り込むと、ここに増えます。" : "まだありません。書類から入れると下書きができます。"}>
              {careers.length === 0
                ? <p className="lead">まだありません。</p>
                : careers.map((c) => (
                  <div key={c.id} className="row">
                    <strong>{c.company_name ?? "（会社名なし）"}</strong>
                    {c.title ? `　${c.title}` : ""}　{c.start_ym ?? ""}〜{c.end_ym ?? "現在"}
                    <button className="mini" onClick={() => deleteRow("careers", c.id)}>消す</button>
                  </div>
                ))}
            </Fold>
            <Fold title={`スキル（${skills.length}件）`} role="view"
              supplement={skills.length ? "誰にでも使える汎用カテゴリで持っています。" : "まだありません。"}>
              {skills.length === 0
                ? <p className="lead">まだありません。</p>
                : skills.map((sk) => (
                  <div key={sk.id} className="row">
                    {SKILL_LABELS[sk.category_code] ?? sk.category_code}
                    {sk.note ? `: ${sk.note}` : ""}
                    <button className="mini" onClick={() => deleteRow("user_skills", sk.id)}>消す</button>
                  </div>
                ))}
            </Fold>
            <Fold title={`収入の推移（${salary.length}年分）`} role="view"
              supplement={salary.length ? "額面と手取りの差が見えます。" : "まだありません。給与明細や源泉徴収票から入れられます。"}>
              {salary.length === 0
                ? <p className="lead">まだありません。</p>
                : salary.map((sal) => (
                  <div key={sal.id} className="row">
                    {sal.year}年　額面 {manYen(sal.gross_yen)}
                    {sal.source === "ai_payslip_estimate" ? "（推定）" : ""}
                    <StackedBar
                      colors={["#1e2a5a", "#8fa3e8", "#5b7bc7"]}
                      segments={[
                        { label: "手取り", value: sal.take_home_yen ?? 0, text: manYen(sal.take_home_yen) },
                        { label: "社会保険料", value: sal.social_insurance_yen ?? 0, text: manYen(sal.social_insurance_yen) },
                        { label: "税金", value: sal.tax_yen ?? 0, text: manYen(sal.tax_yen) },
                      ]} />
                    <button className="mini" onClick={() => deleteRow("salary_history", sal.id)}>消す</button>
                  </div>
                ))}
            </Fold>
            <Fold title="履歴書・職務経歴書を出す" role="edit"
              supplement="入れた経歴が、そのまま提出できる書類になります。">
              <ExportDocs careers={careers} skills={skills} salary={salary}
                exportProfile={assump.exportProfile ?? {}}
                onSaveProfile={(pr) => saveAssump({ ...assump, exportProfile: pr })} />
            </Fold>
          </>
        ) : tab === "actions" ? (
          <>
            <div className="tab-heading"><h1>やること</h1></div>
            <Legend />
            {!hasNumbers && emptyGuide}
            {hasNumbers && (
              <section className="card">
                <h2>いまの差</h2>
                {calc.assetGap != null && calc.input.targetAssetsYen != null
                  ? <div className="row">資産：目標 {manYen(calc.input.targetAssetsYen)} に対して、今のペースの見込み {manYen(calc.projected)}。差は {manYen(calc.assetGap)} です。</div>
                  : <div className="row">資産の目標はまだ置かれていません。「これから」で置くと差が見えます。</div>}
                {assump.targetIncomeYen != null
                  ? <div className="row">年収：目標 {manYen(assump.targetIncomeYen)} に対して、いま {manYen(profile.current_income_yen)}。差は {manYen(calc.incomeGap)} です。</div>
                  : <div className="row">年収の目標はまだ置かれていません。</div>}
                {calc.assetGap != null && calc.input.targetAssetsYen != null && (
                  <GapChart projected={calc.projected} target={calc.input.targetAssetsYen}
                    projectedText={manYen(calc.projected)}
                    targetText={manYen(calc.input.targetAssetsYen)}
                    gapText={manYen(calc.assetGap)} />
                )}
              </section>
            )}
            <p className="lead">
              差は事実として置きます。どう埋めるかは、あなたの言葉で決めてください。
              書いたことは「まとめ」と壁打ちに出ます。
            </p>
            {([
              ["earn", "稼ぎ方", "今の仕事で役割を広げる？ 場所を変える？ もう1つ作る？ — どうしたいですか。", "例：今の会社で役割を広げる相談をする／事業の柱を1つ決める"],
              ["use", "使い方", "願いの中で大事に残すものと、見直してもいいものは？", "例：旅行は残す。固定費だけ一度見直す"],
              ["time", "時間のかけ方", "急ぎたい部分と、時間をかけていい部分を分けるなら？", "例：家は急がない。資産は15年かけて育てる"],
              ["goal", "目標の置き方", "10年で区切る目標と、順番を変えていい目標は？", "例：教育は順番を守る。大きなことは後ろにずらしてよい"],
            ] as const).map(([key, label, question, placeholder]) => (
              <div key={key}>
                <label>{label}</label>
                <p className="lead">{question}</p>
                <textarea rows={2} maxLength={1000} defaultValue={decisions[key] ?? ""} key={decisions[key] ?? ""}
                  placeholder={placeholder}
                  onBlur={(e) => saveAssump({
                    ...assump, decisions: { ...decisions, [key]: e.target.value },
                  })} />
              </div>
            ))}
            <section className="card">
              <h2>今月やること（1つだけ、自分の言葉で）</h2>
              <textarea rows={2} maxLength={1000} defaultValue={assump.decideFirst ?? ""}
                key={assump.decideFirst ?? ""}
                placeholder="例：上司に役割の相談をする日を決める／固定費を1つだけ調べる／地方の家を1件見に行く"
                onBlur={(e) => saveAssump({ ...assump, decideFirst: e.target.value })} />
              <p className="lead">→ ここに書いた言葉が、「まとめ」の最初の一手にそのまま出ます。</p>
            </section>
            <section className="card">
              <h2>AIアドバイスの材料</h2>
              <p className="lead">壁打ちに送る材料は下のとおりです。書いた言葉が増えるほど、問いも具体的になります。</p>
              <div className="chips">
                {profile.current_income_yen != null && <span className="chip static">年収 {manYen(profile.current_income_yen)}</span>}
                {requiredIncome != null && <span className="chip static">必要な年収 {manYen(requiredIncome)}</span>}
                {calc.assetGap != null && <span className="chip static">資産の差 {manYen(calc.assetGap)}</span>}
                {Object.keys(coachWords).map((k) => (
                  <span key={k} className="chip static">{{
                    scene: "10年後の場面", origin: "設計の原点",
                    decision_earn: "決めたこと（稼ぎ方）", decision_use: "決めたこと（使い方）",
                    decision_time: "決めたこと（時間のかけ方）", decision_goal: "決めたこと（目標の置き方）",
                  }[k] ?? k}</span>
                ))}
              </div>
              <button className="ghost" onClick={() => setTab("summary")}>まとめで壁打ちする</button>
            </section>
            <Fold title="試す" role="edit"
              supplement="数字を触ると、見込みがその場で変わります。保存はされません。">
              <TryNumbers profile={profile} rate={calc.input.annualReturnRate} />
            </Fold>
          </>
        ) : (
          <>
            <div className="tab-heading"><h1>お金の内訳</h1></div>
            <Legend />
            {!hasProjection && plan.lifetimeYen === 0 ? emptyGuide : (
              <>
                {plan.lifetimeYen > 0 && (
                  <section className="card">
                    <h2>生涯に必要なお金 {manYen(plan.lifetimeYen)}</h2>
                    <StackedBar
                      colors={["#1e2a5a", "#5b7bc7"]}
                      segments={[
                        { label: "一度きり（家・車・教育など）", value: plan.onceYen, text: manYen(plan.onceYen) },
                        { label: "毎年分（生活費・旅行など）", value: plan.yearlyYen, text: manYen(plan.yearlyYen) },
                      ]} />
                    {plan.items.map((i) => (
                      <div key={i.key} className="row">
                        {i.label}　{manYen(i.yen)}
                        <span className="note">（{i.kind === "once" ? "一度きり" : "毎年分"}）</span>
                      </div>
                    ))}
                    {plan.pensionYen > 0 && (
                      <div className="row">年金でまかなう分　−{manYen(plan.pensionYen)}</div>
                    )}
                  </section>
                )}
                {plan.requiredIncomeYen != null && (
                  <section className="card hero-panel">
                    <h2>必要な年収は、こう出ています</h2>
                    <p className="lead">
                      生涯に必要なお金 {manYen(plan.netLifetimeYen)}
                      ÷ 働く年数 {plan.workingYears}年
                      ÷ 0.7（税・社会保険料などで手元に残る割合の概算）
                    </p>
                    <p className="hero-value">{manYen(plan.requiredIncomeYen)}</p>
                    <p className="lead">
                      生活費は {plan.lifeYears}年分で見ています。
                      前提を変えると、この金額も変わります。
                    </p>
                  </section>
                )}
                <Fold title="計算・投資の前提" role="edit"
                  supplement="利回りと年金の前提です。変えると見込みが変わります。">
                  {numField("想定利回り（%）", Math.round((assump.annualReturnRate ?? 0.05) * 100),
                    (v) => saveAssump({ ...assump, annualReturnRate: v != null ? v / 100 : undefined }))}
                  {numField("配偶者の収入（年額・円、未入力でも可）", assump.spouseIncomeYen,
                    (v) => saveAssump({ ...assump, spouseIncomeYen: v ?? undefined }))}
                  {numField("年金見込み（月額・円、未入力でも可）", assump.pensionMonthlyYen,
                    (v) => saveAssump({ ...assump, pensionMonthlyYen: v ?? undefined }))}
                </Fold>
                <Fold title="内訳を直す" role="edit"
                  supplement="月の生活費と、願いごとの予算です。">
                  {numField("月の生活費（円）", assump.monthlyLivingYen,
                    (v) => saveAssump({ ...assump, monthlyLivingYen: v ?? undefined }))}
                  {WISH_KEYS.map((k) => (
                    <div key={k}>
                      {numField(`${WISH_LABELS[k]}の予算（円）`, assump.wantDetails?.[k]?.budgetYen,
                        (v) => saveAssump({ ...assump, wantDetails: {
                          ...assump.wantDetails,
                          [k]: { ...assump.wantDetails?.[k], budgetYen: v ?? undefined },
                        } }))}
                    </div>
                  ))}
                </Fold>
                {hasProjection && (
                <section className="card">
                  <h2>計算の流れ</h2>
                  <div className="row">今の資産 {profile.current_assets_yen != null ? manYen(profile.current_assets_yen) : "未入力"}</div>
                  <div className="row">毎月の積立 {profile.monthly_saving_yen != null ? manYen(profile.monthly_saving_yen) : "未入力"}</div>
                  <div className="row">想定利回り 年{Math.round(calc.input.annualReturnRate * 100)}%</div>
                  <div className="row">10年後の見込み {manYen(calc.projected)}</div>
                  {(() => {
                    const grown = Math.round((profile.current_assets_yen ?? 0) * Math.pow(1 + calc.input.annualReturnRate, 10));
                    const contributed = (profile.monthly_saving_yen ?? 0) * 120;
                    const returns = Math.max(0, calc.projected - grown - contributed);
                    const rows: [string, number][] = [
                      ["今の資産が育つ分", grown], ["積立の元本", contributed], ["運用で増える分", returns],
                    ];
                    return (
                      <>
                        <h3>見込みの内訳</h3>
                        <StackedBar segments={rows.map(([label, v]) => ({
                          label, value: v, text: manYen(v),
                        }))} />
                      </>
                    );
                  })()}
                  {assump.pensionMonthlyYen != null && (
                    <div className="row">年金見込み 月{manYen(assump.pensionMonthlyYen)}（年{manYen(assump.pensionMonthlyYen * 12)}）は、老後の暮らしの支えとして別に置いています。</div>
                  )}
                  {calc.assetGap != null && calc.input.targetAssetsYen != null ? (
                    <>
                      <div className="row">目標 {manYen(calc.input.targetAssetsYen)} との差 {manYen(calc.assetGap)}</div>
                      <div className="row">
                        差を積立だけで埋めるなら月 {manYen(calc.requiredMonthly)} が必要、という計算です。
                        やるかどうかは、あなたが決めることです。
                      </div>
                    </>
                  ) : (
                    <div className="row">目標はまだ置かれていません。「これから」で置くと、差が見えます。</div>
                  )}
                </section>
                )}
              </>
            )}
          </>
        )}
        {msg && <div className={`msg${msg.error ? " error" : ""}`}>{msg.text}</div>}
      </main>
      {session && !showOnboarding && (
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} aria-pressed={tab === t.id}>
              <TabIcon id={t.id} />
              <span className="tab-label">{t.label}</span>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
