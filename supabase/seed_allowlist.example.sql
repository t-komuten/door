-- 招待リスト。URLを共有する前に、招待する人のメールアドレスを入れて SQL Editor で実行する。
-- allowlist に1行でもあると、リスト外の人はAI読み取り・壁打ちを使えなくなる（ログイン自体は可能）。
-- 自分のアドレスも忘れずに入れること。
insert into public.allowlist (email) values
  ('your-email@example.com')
on conflict (email) do nothing;
