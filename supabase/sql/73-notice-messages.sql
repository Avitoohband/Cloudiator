-- Cloudiator 2.0.5, SQL73 (M63, with 72-gifts.sql): Known bug and Fixed notices also go to Messages › Admin messages. Avi, 21 Dec
-- 2026: "it should be also in the notifications, even if some player press the X button and then he refresh the game, maybe it doesn't
-- show up, but you can see it in the messages." Through the question form he chose "Copy each to Admin messages, 2.0.5 (Recommended)".
-- Design: docs/superpowers/specs/2026-12-21-gifts-design.md, "Notices also in Messages".
--
-- What.
-- 1. public.owner_notices (66-bug-notices.sql, the latest source), action post: in the same transaction as the notice, one broadcast
--    message (public.game_messages): kind admin, title "Known bug" or "Fixed" (the notice's lead word), preview the notice's text,
--    body [{"p": text}], published at the notice's own posting time. Its answer is unchanged. A refused post (invalid, rate-limited,
--    live cap) posts no message, End leaves the message, and the operator hides one as any other (private.hide_message). It is a
--    normal Admin message: listed under Messages › Admin messages and counted in the unread badge of gladiators made before it.
--    The post now takes the revision row (public.world_revision_state) right after the posters' advisory lock and only then reads the
--    clock: the notice's mirror trigger takes that row anyway, and a wait for it after the clock was read would leave the message
--    older than the backend's 5-second window below, so the post would fail. Every other line is 66-bug-notices.sql's.
-- 2. private.guard_team_reply (29-team-reply-guard.sql, the latest source): the backend (service_role) still may insert a current team
--    reply, and now also the Admin copy of a notice, nothing else. A copy must be current (the same 5,000 ms before to 1,000 ms after
--    private.planning_now_ms() window), for everyone (no recipient, no action) and exactly a notice's copy: a notice posted at that
--    millisecond with that text and kind, titled by its kind, its body [{"p": text}], and fewer such copies stored than such notices.
--    A notice and its copy commit together, so another transaction sees both or neither: the backend's key, through the Data API or
--    otherwise, can neither post its own broadcast nor a second copy of a notice. The refusal is unchanged (42501, "backend may insert
--    only a current team reply": tests/db/messages.test.ts pins it).
--
-- Least privilege: no new grant. public.owner_notices stays invoker and the backend's alone; the copy uses the backend's existing column
-- INSERT on public.game_messages (kind, title, preview, body, published_at_ms; 28-feedback-buyback.sql), its EXECUTE on
-- private.valid_message_body and its SELECT on private.game_notices; no client role gains anything.
--
-- Reapplicable source (both definitions are create or replace, their ACLs restated). Committed M01-M62 are immutable; deploy only the
-- separately generated migration M63. No replay block: nothing tests/db/economy.test.ts reapplyEconomy() re-commits defines either.
-- Relies on: 18-messages.sql and 28-feedback-buyback.sql (public.game_messages, its column grant and body check), 29-team-reply-guard.sql
-- (the guard's trigger, unchanged), 66-bug-notices.sql (private.game_notices, its mirror trigger, private.owner_notice_json),
-- 26-game-info.sql (private.game_info_editors), 02-build-schedule.sql (private.planning_now_ms).
-- Locks: CREATE OR REPLACE FUNCTION locks only the functions' catalog rows.

begin;

-- 1. The owner Notices tab: 66-bug-notices.sql's function, with the revision row before the clock and the Admin copy in post.
create or replace function public.owner_notices(actor_id uuid, mcp boolean, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  act text; now_ms bigint; hours numeric; body_text text; notice private.game_notices%rowtype;
begin
  -- The caller first: a Game Info editor, never the MCP credential, for every action.
  if mcp is distinct from false or actor_id is null
    or not exists(select 1 from private.game_info_editors e where e.user_id=actor_id) then
    return '{"ok":false,"code":"forbidden"}'::jsonb;
  end if;
  if jsonb_typeof(input) is distinct from 'object' or input->'tab' is distinct from '"notices"'::jsonb
    or jsonb_typeof(input->'action') is distinct from 'string' then
    return '{"ok":false,"code":"invalid"}'::jsonb;
  end if;
  act:=input->>'action';

  if act='list' then
    if input-array['tab','action']<>'{}'::jsonb then return '{"ok":false,"code":"invalid"}'::jsonb; end if;
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    return jsonb_build_object('ok',true,
      'live',(select coalesce(jsonb_agg(private.owner_notice_json(n) order by n.created_at_ms desc,n.id desc),'[]'::jsonb)
        from private.game_notices n where n.ended_at_ms is null and n.ends_at_ms>now_ms),
      'ended',(select coalesce(jsonb_agg(x.notice order by x.closed desc,x.id desc),'[]'::jsonb)
        from (select private.owner_notice_json(n) as notice,coalesce(n.ended_at_ms,n.ends_at_ms) as closed,n.id
          from private.game_notices n where n.ended_at_ms is not null or n.ends_at_ms<=now_ms
          order by coalesce(n.ended_at_ms,n.ends_at_ms) desc,n.id desc limit 10) x),
      'postedToday',(select count(*) from private.game_notices n where n.created_at_ms>=now_ms/86400000*86400000));
  end if;

  if act='post' then
    if input-array['tab','action','kind','text','hours']<>'{}'::jsonb or not (input ?& array['kind','text','hours'])
      or jsonb_typeof(input->'kind')<>'string' or jsonb_typeof(input->'text')<>'string' or jsonb_typeof(input->'hours')<>'number' then
      return '{"ok":false,"code":"invalid"}'::jsonb;
    end if;
    if input->>'kind' not in ('bug','fixed') then return '{"ok":false,"code":"invalid","reason":"kind"}'::jsonb; end if;
    body_text:=regexp_replace(input->>'text','^[[:space:]]+|[[:space:]]+$','','g');
    if char_length(body_text) not between 1 and 140 or strpos(body_text,chr(10))>0 or strpos(body_text,chr(13))>0 then
      return '{"ok":false,"code":"invalid","reason":"text"}'::jsonb;
    end if;
    hours:=(input->>'hours')::numeric;
    if hours<>trunc(hours) or hours not between 1 and 48 then return '{"ok":false,"code":"invalid","reason":"hours"}'::jsonb; end if;
    -- One poster at a time counts the day's posts and the live ones: every editor shares the limits. Then the revision row, which the
    -- notice's mirror trigger takes too (SQL73): the clock is read after both waits, so the notice and its message carry a current time.
    perform pg_advisory_xact_lock(hashtextextended('owner-notices',0));
    perform 1 from public.world_revision_state r where r.singleton for update;
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    if (select count(*) from private.game_notices n where n.created_at_ms>=now_ms/86400000*86400000)>=20 then
      return '{"ok":false,"code":"rate-limited","reason":"daily-cap"}'::jsonb;
    end if;
    if (select count(*) from private.game_notices n where n.ended_at_ms is null and n.ends_at_ms>now_ms)>=3 then
      return '{"ok":false,"code":"conflict","reason":"live-cap"}'::jsonb;
    end if;
    insert into private.game_notices(kind,body,created_at_ms,ends_at_ms,created_by)
      values(input->>'kind',body_text,now_ms,now_ms+hours::bigint*3600000,actor_id) returning * into notice;
    -- SQL73: the same notice for everyone under Messages › Admin messages, published at its posting time.
    insert into public.game_messages(kind,title,preview,body,published_at_ms)
      values('admin',case notice.kind when 'bug' then 'Known bug' else 'Fixed' end,notice.body,
        jsonb_build_array(jsonb_build_object('p',notice.body)),notice.created_at_ms);
    return jsonb_build_object('ok',true,'notice',private.owner_notice_json(notice));
  end if;

  if act='end' then
    if input-array['tab','action','id']<>'{}'::jsonb or jsonb_typeof(input->'id') is distinct from 'string'
      or input->>'id' collate "C" !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return '{"ok":false,"code":"invalid"}'::jsonb;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('owner-notices',0));
    select n.* into notice from private.game_notices n where n.id=(input->>'id')::uuid for update;
    if not found then return '{"ok":false,"code":"not-found"}'::jsonb; end if;
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    if notice.ended_at_ms is not null or notice.ends_at_ms<=now_ms then return '{"ok":false,"code":"conflict"}'::jsonb; end if;
    update private.game_notices n set ended_at_ms=now_ms where n.id=notice.id returning n.* into notice;
    return jsonb_build_object('ok',true,'notice',private.owner_notice_json(notice));
  end if;

  return '{"ok":false,"code":"invalid"}'::jsonb;
end $$;
revoke all on function public.owner_notices(uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.owner_notices(uuid,boolean,jsonb) to service_role;

-- 2. The backend's message inserts: a current team reply, or the Admin copy of a notice posted in the same transaction. Every other
-- role is untouched (the operator posts and hides broadcasts as before; no client role holds INSERT). The trigger, unchanged since
-- 29-team-reply-guard.sql, fires before the table's CHECKs.
create or replace function private.guard_team_reply() returns trigger
language plpgsql security invoker set search_path='' as $$
declare now_ms bigint;
begin
  if current_user='service_role' then
    now_ms:=private.planning_now_ms();
    if new.published_at_ms is null or new.published_at_ms<now_ms-5000 or new.published_at_ms>now_ms+1000
      or not coalesce((new.kind='team-reply' and new.recipient_id is not null)
        or (new.kind='admin' and new.recipient_id is null and new.action is null
          and (select count(*) from private.game_notices n where n.created_at_ms=new.published_at_ms and n.body=new.preview
              and new.title=case n.kind when 'bug' then 'Known bug' when 'fixed' then 'Fixed' end
              and new.body=jsonb_build_array(jsonb_build_object('p',n.body)))
            >(select count(*) from public.game_messages m where m.kind='admin' and m.recipient_id is null and m.action is null
              and m.published_at_ms=new.published_at_ms and m.title=new.title and m.preview=new.preview and m.body=new.body)),false) then
      raise exception 'backend may insert only a current team reply' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.guard_team_reply() from public,anon,authenticated,service_role;

notify pgrst, 'reload schema';
commit;
