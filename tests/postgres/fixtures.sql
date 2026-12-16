\set a '00000000-0000-0000-0000-000000000001'
\set b '00000000-0000-0000-0000-000000000002'
insert into auth.users values (:'a'), (:'b');
insert into profiles(user_id, age, current_assets_yen) values (:'a', 31, 123456);
insert into plans(user_id, assumptions) values (:'a', '{"targetIncomeYen":4567890}');
create temp table old_profile as select to_jsonb(p) as data from profiles p;
create temp table old_plan as select to_jsonb(p) as data from plans p;
