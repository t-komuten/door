import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import DocImport from "./components/DocImport";
import Onboarding from "./components/Onboarding";
import ExportDocs from "./components/ExportDocs";
import { coach } from "./lib/api";
import { projectAssets, requiredMonthlySaving } from "./lib/calc";
import { unknownAmounts } from "./lib/coachCheck";
import { APP_NAME, TABS, type TabId } from "./lib/config";
import Logo from "./components/Logo";
import { AreaChart, ColumnChart, CompareBars, Fold, GapChart, Legend, StackedBar } from "./components/ui";
import { manYen, numOrNull } from "./lib/format";
import { supabase } from "./lib/supabase";
import {
  SKILL_LABELS, type Assumptions, type Career, type CoachResult,
  type ExtractDraft, type Profile, type SalaryYear, type UserSkill,
} from "./lib/types";

// 本番: メールリンク認証 + Supabase保存 + 書類AI読み取り + 書類出力 + AI壁打ち。
// 数字はルール計算（calc.ts）、言葉だけAI。金額アップの提案はしない（2026-12-13決定）。
const EMPTY_PROFILE: Profile = {
  age: null, current_job_title: null, current_income_yen: null,
  current_assets_yen: null, monthly_saving_yen: null,
};
const YEARS = [1, 3, 5, 10];

// Lucide系の線アイコン（依存を増やさずインラインSVGで）
function TabIcon({ id }: { id: TabId }) {
  const paths: Record<TabId, ReactNode> = {
    summary: (<><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4a3 3 0 0 1 6 0" /><path d="M9 11h6M9 15h4" /></>),
    future: (<><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5-5 2 2-5z" /></>),
    me: (<><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 5-6 8-6s6.5 2 8 6" /></>),
    actions: (<><path d="m4 12.5 4.5 4.5L20 5.5" /><path d="M4 19h16" /></>),
    money: (<><path d="M3 7a2 2 0 0 1 2-2h13a1 1 0 0 1 1 1v2" /><path d="M3 7v10a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H5a2 2 0 0 1-2-2Z" /><circle cx="16.5" cy="14" r="1" fill="currentColor" /></>),
  };
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[id]}
    </svg>
  );
}


// 10年後の目標から1/3/5年を等比逆算で補完。手で直した目安は上書きしない。
function backcast(a: Assumptions, profile?: Profile): Assumptions {
  const milestones = { ...a.milestones };
  const fill = (target: number | undefined, current: number | null | undefined,
    key: "incomeYen" | "assetsYen", manualKey: "income" | "assets") => {
    if (target == null || target <= 0) return;
    const from = current != null && current > 0 ? current : target / 2;
    for (const y of [1, 3, 5]) {
      if (a.milestonesManual?.[String(y)]?.[manualKey]) continue;
      const v = Math.round(from * Math.pow(target / from, y / 10));
      milestones[String(y)] = { ...milestones[String(y)], [key]: v };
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
    if (empty && !assump.onboarded) setShowOnboarding(true);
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

  async function finishOnboarding(next: Profile, wants: string[]) {
    setProfile(next);
    setShowOnboarding(false);
    setTab("summary");
    await saveProfile(next);
    await saveAssump({ ...assump, onboarded: true, wants });
  }

  const emptyGuide = (
    <section className="card guide">
      <h2>まだ数字が入っていません</h2>
      <p className="lead">選ぶだけの入口から始めると、ここに結論が出ます。分からないところは飛ばせます。</p>
      <button className="primary" onClick={() => setShowOnboarding(true)}>入口から始める</button>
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
        <span className="brand"><Logo size={30} /><span className="name">{APP_NAME}</span></span>
        {session && <button onClick={() => supabase?.auth.signOut()}>ログアウト</button>}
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
          <Onboarding initial={profile} onFinish={finishOnboarding} />
        ) : tab === "summary" ? (
          <>
            <h1>まとめ</h1>
            <Legend />
            {!hasNumbers ? emptyGuide : (
              <>
                {Object.values(decisions).find(Boolean) && (
                  <section className="card first-step">
                    <h2>最初の一手</h2>
                    <p className="headline">{Object.values(decisions).find(Boolean)}</p>
                    <p className="lead">あなたが決めたことです。「やること」でいつでも書き換えられます。</p>
                  </section>
                )}
              <>
                {/* いきなり資産の結論を出さない。大事にしたいことと、入力した事実の映し返しから入る。 */}
                {assump.wants && assump.wants.length > 0 && (
                  <section className="card">
                    <h2>大事にしたいこと</h2>
                    <div className="chips">
                      {assump.wants.map((w) => <span key={w} className="chip static">{w}</span>)}
                    </div>
                  </section>
                )}
                {assump.scene && (
                  <section className="card">
                    <h2>10年後の場面</h2>
                    <p className="lead">{assump.scene}</p>
                  </section>
                )}
                {factRows.length > 0 && (
                  <section className="card">
                    <h2>いまの私</h2>
                    {factRows.map(([label, value]) => (
                      <div key={label} className="row">{label}　{value}</div>
                    ))}
                  </section>
                )}
                <section className="card">
                  <h2>お金の見込み</h2>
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
                  {calc.assetGap != null && calc.input.targetAssetsYen != null && (
                    <GapChart projected={calc.projected} target={calc.input.targetAssetsYen}
                      projectedText={manYen(calc.projected)}
                      targetText={manYen(calc.input.targetAssetsYen)}
                      gapText={manYen(calc.assetGap)} />
                  )}
                  {assump.targetIncomeYen != null && profile.current_income_yen != null && (
                    <GapChart projected={profile.current_income_yen} target={assump.targetIncomeYen}
                      projectedText={manYen(profile.current_income_yen)}
                      targetText={manYen(assump.targetIncomeYen)}
                      gapText={manYen(calc.incomeGap)}
                      projectedLabel="今の年収" targetLabel="必要な年収" />
                  )}
                </section>
              </>
              </>
            )}
            {Object.values(decisions).some(Boolean) && (
              <Fold title="決めたこと" role="view" supplement="「やること」で書いた言葉です。" defaultOpen>
                {decisions.earn && <div className="row">稼ぎ方: {decisions.earn}</div>}
                {decisions.use && <div className="row">使い方: {decisions.use}</div>}
                {decisions.time && <div className="row">時間のかけ方: {decisions.time}</div>}
                {decisions.goal && <div className="row">目標の置き方: {decisions.goal}</div>}
              </Fold>
            )}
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
            <h1>これから</h1>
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
                ["house", "家", ["買う", "買わない", "決めていない"]],
                ["travel", "旅行", ["年1回は行きたい", "たまにでいい", "決めていない"]],
                ["education", "子どもの教育", ["しっかりかけたい", "ほどほどに", "決めていない"]],
                ["car", "車", ["持ちたい", "持たない", "決めていない"]],
                ["oldage", "老後の暮らし", ["ゆとりを持ちたい", "質素でいい", "決めていない"]],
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
                  <AreaChart
                    points={[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((y) => ({
                      year: y,
                      value: projectAssets({ ...calc.input, targetAssetsYen: 0, years: y }),
                    }))}
                    target={calc.input.targetAssetsYen}
                    targetText={calc.input.targetAssetsYen != null
                      ? manYen(calc.input.targetAssetsYen) : undefined} />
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
        ) : tab === "me" ? (
          <>
            <h1>いまの私</h1>
            <Legend />
            <section className="card">
              <h2>登録の状況</h2>
              <div className="chips">
                <span className="chip static">プロフィール {profileDirty ? "未保存の変更あり" : factRows.length ? "登録済み" : "まだ"}</span>
                <span className="chip static">経歴 {careers.length}件</span>
                <span className="chip static">スキル {skills.length}件</span>
                <span className="chip static">収入の記録 {salary.length}年分</span>
              </div>
              <p className="lead">分かる範囲で大丈夫です。あとから直せます。</p>
            </section>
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
              <label>今の仕事・役割</label>
              <input value={profile.current_job_title ?? ""}
                onChange={(e) => setProfile({ ...profile, current_job_title: e.target.value })} />
              {numField("年収（円）", profile.current_income_yen,
                (v) => setProfile({ ...profile, current_income_yen: v }))}
              {numField("今の資産（円）", profile.current_assets_yen,
                (v) => setProfile({ ...profile, current_assets_yen: v }))}
              {numField("毎月の積立（円）", profile.monthly_saving_yen,
                (v) => setProfile({ ...profile, monthly_saving_yen: v }))}
              <button className="primary" disabled={busy || !profileDirty} onClick={() => saveProfile()}>
                {profileDirty ? "保存する" : "保存済み"}
              </button>
              <button className="ghost" onClick={() => setShowOnboarding(true)}>入口の質問をもう一度</button>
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
                    {sal.year}年　額面 {manYen(sal.gross_yen)}／社保 {manYen(sal.social_insurance_yen)}／手取り {manYen(sal.take_home_yen)}
                    {sal.source === "ai_payslip_estimate" ? "（推定）" : ""}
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
            <h1>やること</h1>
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
              ["earn", "稼ぎ方"], ["use", "使い方"],
              ["time", "時間のかけ方"], ["goal", "目標の置き方"],
            ] as const).map(([key, label]) => (
              <div key={key}>
                <label>{label}</label>
                <textarea rows={2} defaultValue={decisions[key] ?? ""} key={decisions[key] ?? ""}
                  onBlur={(e) => saveAssump({
                    ...assump, decisions: { ...decisions, [key]: e.target.value },
                  })} />
              </div>
            ))}
            <Fold title="試す" role="edit"
              supplement="数字を触ると、見込みがその場で変わります。保存はされません。">
              <TryNumbers profile={profile} rate={calc.input.annualReturnRate} />
            </Fold>
          </>
        ) : (
          <>
            <h1>お金の内訳</h1>
            <Legend />
            {!hasProjection ? emptyGuide : (
              <>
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
                {numField("想定利回り（%）", Math.round((assump.annualReturnRate ?? 0.05) * 100),
                  (v) => saveAssump({ ...assump, annualReturnRate: v != null ? v / 100 : undefined }))}
                {assump.pensionMonthlyYen == null && (
                  <p className="lead">年金見込みを入れると、老後の支えが内訳に出ます。分からなければ空のままで大丈夫です。</p>
                )}
                {numField("年金見込み（月額・円、未入力でも可）", assump.pensionMonthlyYen,
                  (v) => saveAssump({ ...assump, pensionMonthlyYen: v ?? undefined }))}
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
