create role anon;
create role authenticated;
create role service_role;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select current_setting('request.jwt.claim.sub', true)::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
-- Simulate broad default grants so missing revokes cannot pass by default.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
