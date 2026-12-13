-- 0001 で RLS ポリシーは作ったが、テーブル自体の権限（GRANT）が無いと
-- ログイン済みユーザーでも読み書きできない（2026-12-13、publishable key で
-- skill_categories を読んで permission denied を確認）。
-- SQL Editor でこのファイル全文を実行する。
grant select on public.skill_categories to anon, authenticated;

grant select, insert, update, delete on
  public.profiles,
  public.wishes,
  public.careers,
  public.user_skills,
  public.salary_history,
  public.plans,
  public.adopted_means,
  public.documents,
  public.ai_usage
to authenticated;

-- allowlist はクライアントから触らせない（招待管理はダッシュボード側のみ）。
revoke all on public.allowlist from anon, authenticated;
