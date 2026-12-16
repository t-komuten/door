import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  LatestSerialSaver, normalizeLists, normalizeLoadedUserData, type QueryResult, type SerialSaveResult,
} from "../src/lib/userData";

const ok = (data: unknown): QueryResult<unknown> => ({ data, error: null });
const empty = () => ({
  fieldStates: ok([]), profile: ok(null), careers: ok([]), skills: ok([]), salary: ok([]), plan: ok(null),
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
  results.profile = ok({ user_id: "user-a", version: 1, age: 40, current_income_yen: 123 });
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
    user_id: "user-a", version: 1, age: 40, current_income_yen: 123,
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

// 4C: 状態行失敗を空扱いしない
{
  const state = {
    user_id: "u",
    field_key: "age",
    state: "confirmed",
    origin: "direct",
    confidence: null,
    choice_codes: [],
    own_words: null,
    approved_at: null,
    updated_at: "date",
    version: 1,
  };
  const load = (data: unknown) => normalizeLoadedUserData("u", { ...empty(), fieldStates: ok(data) });
  for (const patch of [
    { user_id: "v" },
    { field_key: "bad" },
    { state: "bad" },
    { origin: "bad" },
    { confidence: "bad" },
    { version: 0 },
    { version: 1.1 },
    { version: 2 ** 53 },
    { updated_at: null },
    { own_words: 1 },
    { approved_at: 1 },
    { choice_codes: [0] },
  ])
    assert.equal(load([{ ...state, ...patch }]).ok, false);
  for (const data of [null, {}, [null], [state, state]]) assert.equal(load(data).ok, false);
  assert.equal(
    normalizeLoadedUserData("u", { ...empty(), fieldStates: { error: { message: "error" }, data: [] } }).ok,
    false,
  );
  for (const version of [undefined, 0, 1.1, "1"])
    assert.equal(
      normalizeLoadedUserData("u", { ...empty(), profile: ok({ user_id: "u", version }) }).ok,
      false,
    );
  const absent = load([]);
  if (!absent.ok) throw Error();
  assert.equal(absent.data.snapshot.profile, null);
  assert.equal(absent.data.snapshot.profileVersion, null);
  const full = normalizeLoadedUserData("u", {
    ...empty(),
    fieldStates: ok([state]),
    profile: ok({ user_id: "u", version: 4, age: 31 }),
    plan: ok({ user_id: "u", id: "p", version: 8, assumptions: { story: { now: "before" } } }),
  });
  if (!full.ok) throw Error();
  const { snapshot } = full.data;
  full.data.assumptions.story!.now = "after";
  full.data.profile.age = 45;
  assert.equal(snapshot.assumptions.story?.now, "before");
  assert.equal(snapshot.profile?.age, 31);
  assert.equal(snapshot.profileVersion, 4);
  assert.equal("version" in full.data.profile, false);
  const lists = normalizeLists("u", empty());
  assert.ok(lists.ok && !("snapshot" in lists.data));
  assert.equal(snapshot.fieldStates.length, 1);
}
