-- 束7Aの裁定。会話の1発言（2,000文字）とは別に、本人が選んで残す一文は500文字まで。
begin;
set local plpgsql.check_asserts=on;
\set uid '00000000-0000-0000-0000-000000000071'
insert into auth.users values (:'uid');
set local role authenticated;
set local request.jwt.claim.sub=:'uid';
do $$
declare
  first_text text := repeat('文',500);
  change jsonb := '{"state":"confirmed","origin":"chat"}';
  replacement text := '今月は予定を見直す';
begin
  perform apply_field_change('chat_sentence',null,null,null,
    change || jsonb_build_object('value',jsonb_build_object('text',first_text)));
  assert (select assumptions->>'chatSentence'=first_text and version=1 from plans);
  assert (select field_key='chat_sentence' and state='confirmed' and origin='chat'
          and version=1 from field_states);

  begin
    perform apply_field_change('chat_sentence',1,null,1,
      change || jsonb_build_object('value',jsonb_build_object('text',first_text || '字')));
    assert false, '501文字は保存できない';
  exception when raise_exception then
    assert sqlerrm='文章の形式・長さ・空白を確認してください';
  end;
  assert (select assumptions->>'chatSentence'=first_text and version=1 from plans);
  assert (select version=1 from field_states where field_key='chat_sentence');

  perform apply_field_change('chat_sentence',1,null,1,
    change || jsonb_build_object('value',jsonb_build_object('text',replacement)));
  assert (select assumptions=jsonb_build_object('chatSentence',replacement) and version=2 from plans);
  assert (select field_key='chat_sentence' and state='confirmed' and origin='chat'
          and version=2 from field_states);
  assert not exists(select from field_candidates);
end $$;
rollback;
\echo 'chat sentence passed'
