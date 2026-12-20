import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  LatestSerialSaver, normalizeLoadedUserData, normalizeLists, type QueryResult, type SerialSaveResult,
} from "../src/lib/userData";

const ok = (data: unknown): QueryResult<unknown> => ({ data, error: null });
const empty = () => ({
  profile: ok(null), careers: ok([]), skills: ok([]), salary: ok([]), plan: ok(null), fieldStates: ok([]),
});

// C-01/C-02: 行なしは明示的な空。エラーや形の崩れを空として扱わない。
{
  const r = normalizeLoadedUserData("user-b", empty());
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.data.profile.current_income_yen, null);
    assert.deepEqual(r.data.assumptions, {});
    assert.equal(r.data.plan, null);
  }
}
for (const key of ["profile", "careers", "skills", "salary", "plan"] as const) {
  const results = empty();
  results[key] = { data: null, error: { message: "boom" } };
  assert.equal(normalizeLoadedUserData("user-a", results).ok, false, key);
}
{
  const results = empty();
  results.careers = ok(null); // 配列であるべき応答の null
  assert.equal(normalizeLoadedUserData("user-a", results).ok, false);
}
{
  const results = empty();
  results.profile = ok({ user_id: "user-a", version: 2, age: 40, current_income_yen: 123 });
  assert.equal(normalizeLoadedUserData("user-b", results).ok, false); // 別利用者の行
}
{
  const results = empty();
  results.plan = ok({ id: "p1", user_id: "user-a", assumptions: { scene: "x" } });
  assert.equal(normalizeLoadedUserData("user-a", results).ok, false); // version なし
}
{
  const results = empty();
  results.profile = ok({
    user_id: "user-a", version: 2, age: 40, current_income_yen: 123,
    created_at: "2026-01-01", updated_at: "2026-01-02",
  });
  results.plan = ok({
    id: "p1", user_id: "user-a", version: 3, assumptions: { onboarded: true },
  });
  const r = normalizeLoadedUserData("user-a", results);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.data.profile.age, 40);
    assert.equal("user_id" in r.data.profile, false);
    assert.equal("created_at" in r.data.profile, false);
    assert.deepEqual(r.data.plan, { id: "p1", version: 3 });
  }
}

// H-01/H-02/H-03 の静的回帰: Edge Functions が allowlist 全件取得や失敗時許可へ戻らないこと、
// migration がクライアント書込取消・一意性・予約の原子化を持つこと。
for (const path of [
  "supabase/functions/extract-document/index.ts",
  "supabase/functions/coach/index.ts",
]) {
  const src = readFileSync(path, "utf8");
  assert.ok(src.includes('rpc("is_allowlisted"'), path);
  assert.ok(src.includes('rpc("reserve_ai_usage_v2"'), path);
  assert.ok(src.includes('rpc("finalize_ai_usage"'), path);
  assert.equal(src.includes("allowlist?select"), false, path);
  assert.equal(src.includes("if (!r.ok) return true"), false, path);
  assert.equal(src.includes("rows.length === 0) return true"), false, path);
}
{
  const sql = readFileSync("supabase/migrations/0003_invite_test_safety.sql", "utf8");
  for (const needle of [
    "create unique index if not exists plans_user_id_unique",
    "plans.version = p_expected_version",
    "pg_advisory_xact_lock",
    "revoke insert, update, delete on public.ai_usage, public.documents from authenticated",
    "revoke insert, update, delete on public.plans from authenticated",
    "grant execute on function public.reserve_ai_usage(uuid, text, text) to service_role",
  ]) assert.ok(sql.includes(needle), needle);
  assert.equal(/delete\s+from\s+public\.plans/i.test(sql), false);
  // 2026-12-14 本番で残っていた TRUNCATE 等を消すため、全テーブルを全取消してから
  // 実CRUD分だけ付け直す。未使用テーブルと allowlist へ付け直さない。
  for (const needle of [
    "from public, anon, authenticated;",
    "grant select on public.skill_categories to anon, authenticated;",
    "grant select, insert, update on public.profiles to authenticated;",
    "grant select, delete on public.careers, public.salary_history to authenticated;",
    "grant select, insert, delete on public.user_skills to authenticated;",
    "grant select on public.plans, public.ai_usage, public.documents to authenticated;",
    "alter table public.adopted_means enable row level security;",
    "alter table public.wishes enable row level security;",
  ]) assert.ok(sql.includes(needle), needle);
  assert.equal(/grant[^;]*\b(truncate|references|trigger)\b/i.test(sql), false);
  assert.equal(/grant[^;]*public\.(wishes|adopted_means|allowlist)\b/i.test(sql), false);
  // service_role のテーブル権限は推測で触らない（RPC の execute だけ）。
  assert.equal(/revoke[^;]*from service_role/i.test(sql), false);
}

async function queueTests() {
  // H-03: 1本ずつ送り、実行中の変更は最新だけを次に送る。
  {
    const calls: number[] = [];
    let active = 0;
    let maxActive = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const successes: [number, boolean][] = [];
    const saver = new LatestSerialSaver<number>(
      async (value): Promise<SerialSaveResult> => {
        calls.push(value);
        active += 1;
        maxActive = Math.max(maxActive, active);
        if (value === 1) await firstGate;
        active -= 1;
        return { ok: true };
      },
      (value, hasPending) => successes.push([value, hasPending]),
      () => { throw new Error("unexpected failure"); },
    );
    const done = saver.enqueue(1);
    void saver.enqueue(2);
    void saver.enqueue(3);
    releaseFirst();
    await done;
    assert.deepEqual(calls, [1, 3]);
    assert.equal(maxActive, 1);
    assert.deepEqual(successes, [[1, true], [3, false]]);
    assert.equal(saver.hasUnsaved, false);
  }

  // 失敗時は実行中に来た最新を未保存として残し、再試行できる。
  {
    const calls: number[] = [];
    const failures: [number, boolean, string][] = [];
    let shouldFail = true;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const saver = new LatestSerialSaver<number>(
      async (value): Promise<SerialSaveResult> => {
        calls.push(value);
        if (value === 1) await gate;
        return shouldFail
          ? { ok: false, conflict: false, message: "offline" } : { ok: true };
      },
      () => {},
      (value, failure) => failures.push([value, failure.conflict, failure.message]),
    );
    const done = saver.enqueue(1);
    void saver.enqueue(2);
    release();
    await done;
    assert.deepEqual(calls, [1]);
    assert.deepEqual(failures, [[2, false, "offline"]]);
    assert.equal(saver.hasUnsaved, true);
    shouldFail = false;
    await saver.retry();
    assert.deepEqual(calls, [1, 2]);
    assert.equal(saver.hasUnsaved, false);
  }

  // 競合は通常失敗と分けて通知する。
  {
    let conflict = false;
    const saver = new LatestSerialSaver<string>(
      async () => ({ ok: false, conflict: true, message: "conflict" }),
      () => {},
      (_value, failure) => { conflict = failure.conflict; },
    );
    await saver.enqueue("plan");
    assert.equal(conflict, true);
    assert.equal(saver.hasUnsaved, true);
  }
}

queueTests()
  .then(() => console.log("all safety tests passed"))
  .catch((e) => { console.error(e); process.exitCode = 1; });

const login = readFileSync("src/App.tsx", "utf8").split("async function sendLink()")[1].split("async function saveProfile")[0];
assert.ok(login.includes("shouldCreateUser: false"));
assert.equal(login.includes("error.message"), false);
const aiApi = readFileSync("src/lib/api.ts", "utf8");
assert.ok(aiApi.includes("idempotencyKey: crypto.randomUUID()"));
assert.equal(/localStorage|sessionStorage/.test(aiApi), false);

// 4C-LOAD: 状態行の破損・読込失敗を legacy として続行しない。
{
  const id = "synthetic";
  const row = { user_id: id, field_key: "age", state: "confirmed", choice_codes: [], origin: "direct",
    confidence: null, own_words: null, approved_at: null, updated_at: "now", version: 1 };
  const load = (fieldStates: QueryResult<unknown>) => normalizeLoadedUserData(id, { ...empty(), fieldStates });
  for (const data of [null, {}, [null], [row, row], ...[
    { user_id: "other" }, { field_key: "extra" }, { state: "invalid" }, { origin: "bad" },
    { confidence: "bad" }, { choice_codes: [3] }, { choice_codes: null }, { own_words: 1 },
    { approved_at: false }, { updated_at: null }, { version: 0 }, { version: Number.MAX_SAFE_INTEGER + 1 },
  ].map(change => [{ ...row, ...change }])]) assert.equal(load(ok(data)).ok, false);
  assert.equal(load({ data: [], error: { message: "failure" } }).ok, false);
  const blank = load(ok([]));
  assert.ok(blank.ok && blank.data.snapshot.profile === null && blank.data.snapshot.profileVersion === null);
  for (const version of [undefined, null, "1", 0, 1.1, Infinity]) {
    assert.equal(normalizeLoadedUserData(id, { ...empty(), profile: ok({ user_id: id, version }) }).ok, false);
  }
  const result = normalizeLoadedUserData(id, { ...empty(), fieldStates: ok([row]),
    profile: ok({ user_id: id, version: 3, age: 30 }),
    plan: ok({ user_id: id, id: "p", version: 8, assumptions: { story: { now: "原文" } } }) });
  if (!result.ok) throw Error("4C-LOAD");
  const { profile, snapshot, assumptions, plan } = result.data;
  assert.equal("version" in profile, false);
  profile.age = 31;
  assumptions.story!.now = "変更";
  plan!.version++;
  row.version++;
  const lists = normalizeLists(id, empty());
  assert.ok(lists.ok && Object.keys(lists.data).sort().join() === "careers,salary,skills");
  assert.equal(snapshot.profile?.age, 30);
  assert.equal(snapshot.profileVersion, 3);
  assert.equal(snapshot.plan?.version, 8);
  assert.equal(snapshot.assumptions.story?.now, "原文");
  assert.equal(snapshot.fieldStates[0].version, 1);
}

// 明細だけの再取得で正本や版を読み書きしないことを、呼び出し側でも固定する。
{
  const app = readFileSync("src/lib/documentService.ts", "utf8");
  const lists = app.match(/  async function reloadLists\b[\s\S]*?\n  \}/)?.[0];
  if (!lists) throw Error("reloadLists");
  assert.ok(lists.includes("normalizeLists("));
  assert.equal(/snapshotRef|field_states|version|planMetaRef/i.test(lists), false);
}
