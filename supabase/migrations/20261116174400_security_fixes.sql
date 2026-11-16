-- Supabase CLI 2.120.0, db pull security_fixes --local --schema public,private --diff-engine pg-delta --yes.
-- Generated from supabase/sql/32-security-fixes.sql on M01-M37. Completed from the source: its statements in its order. The draft
-- revoked all (not only SELECT) on the two history views, wrote the CHECK used between 1 and 200 as its deparsed AND, created the
-- foreign key of free_changes, the index, the trigger and the three policies after the functions, restated the new functions' and
-- tables' grants role by role, and left out the tables' revokes, the restated functions' (unchanged) ACLs and the schema reload.
-- Every function body equals the source's, character for character. No backfill or seed. Supabase owns the transaction.
SET local check_function_bodies = off;

-- Pre-2.0 security fixes (M38): the findings of the 2026-11-15 static security review (docs/security/2026-11-15-static-review.md) that
-- reproduced at runtime on the local stack, one section per finding, with Avi's decisions of 2026-11-16 (plan
-- docs/superpowers/plans/2026-11-16-security-fixes-2.0.md, "Global Constraints"). Reapplicable on M37 for local iteration (create or
-- replace, if not exists, drop ... if exists); deploy only the separately generated migration M38, completed from this file (committed
-- M01-M37 are immutable). Local only until Avi's go; the release order goes in the M38 record (docs/operations/migrations.md). Every
-- function is security invoker with an empty search path, and each restated function is copied from its latest source and changed only
-- as its section says (same signature, language, revokes and grants). No game number, price, fee, limit, reward or rule changes beyond
-- what a section names.
--
-- S-01. Free changes (Task 2). The three free changes, wear-title (public.wear_title, 22-titles.sql), change-appearance
--    (public.change_appearance, 18-messages.sql) and set-tournament-opt-in (public.set_tournament_opt_in, 09-tournaments.sql), wrote a
--    permanent receipt even when nothing changed and had no budget beyond the per-minute command limit. Now:
--    - A change to what the gladiator already has (the worn title, none included; the look, compared as jsonb; the opt-in flag) answers
--      {ok:true, value:<today's value object>} with no receiptId key: no receipt, no update and no charge. It is decided after every
--      existing refusal (the opt-in: after processing). A retried operation id that holds no receipt is decided again (never conflict):
--      when another change came between, it applies.
--    - Every other accepted change is charged to one per-account budget shared by the three: 200 changes per game day
--      (floor(private.planning_now_ms() / 14,400,000)). private.free_changes keeps each account's game day and how many it used;
--      private.charge_free_change(actor_id) counts one (a new or other game day starts again at 1) or answers false at 200. Over it the
--      command answers {ok:false, code:'daily-limit'} (HTTP 409, the code send-feedback answers over its 5 a day) and writes nothing,
--      so the same operation may be sent again on the next game day. A replay of an existing receipt still answers from the receipt,
--      before any budget check.
--    The budget row is backend only (row security on, a backend_only policy for service_role as private.command_attempts has), deleted
--    with its account (on delete cascade), one row per account (a player table, kept).
--
-- S-02. Bounded history reads (Task 4). The history views public.gladiator_history_reads and public.gladiator_history_counts
--    (31-history-sellers.sql) granted SELECT to anon and authenticated, so a client could leave out the gladiator filter and read the
--    whole population's rows with an exact count. Now:
--    - The two views lose SELECT for anon and authenticated (service_role keeps it); their definitions are unchanged.
--    - Clients read one gladiator's history through two functions, the only functions a client role may execute:
--      public.gladiator_history_page(gladiator_id, history_kind, after_ms, after_entry) returns that gladiator's rows of one kind with
--      every view column but gladiator_id (same names and types), newest first by fought_at_ms and then by entry_id, after the
--      cursor's row (fought_at_ms < after_ms, or equal with entry_id > after_entry), 20 at most (HISTORY_PAGE, src/lib/api/reads.ts);
--      public.gladiator_history_tally(gladiator_id) returns exactly one row of that gladiator's counts of each kind and of wins (zeros
--      without history). Both refuse with SQLSTATE 22023 (HTTP 400): a null gladiator id; for the page also a kind other than arena,
--      tournament or expedition, exactly one of after_ms and after_entry, or an after_entry over 80 characters.
--    - Both are plpgsql, stable (callable with GET), security invoker, search_path='', EXECUTE for anon, authenticated and service_role
--      only (none for PUBLIC). Their bodies restate the two views' queries with the gladiator (and the kind) applied inside each union
--      branch: an invoker function cannot read a view its caller has no SELECT on, and a SECURITY DEFINER function is an access-audit
--      finding. The views' clock_timestamp() is read as statement_timestamp() (a STABLE function may not evaluate a volatile
--      expression). The reader's own privileges and row security on the open projections beneath apply, as they did through the views;
--      tests/db/history.test.ts pins the functions' rows and counts to the views'.
--
-- S-03. Game Info rate budgets (Task 6). Every syntactically valid game-info request reached Auth and the service-role store RPC
--    (public.edit_game_info, public.review_feedback) before the editor allowlist refused it, with no rate budget. Now the game-info Edge
--    function charges a budget after Auth and before the store:
--    - A verified editor's request (a signed-in account, editor or not) is charged the account's shared command budget,
--      public.consume_command_rate(actor_id, false) (24-dungeons.sql, unchanged): the same 60 a rolling minute as game-command, shared
--      with it, and counted as the owner's activity as every command is. The Edge function maps -1 (a system identity) to forbidden.
--    - The MCP credential (no account) has its own budget, 60 a rolling minute: private.mcp_attempts keeps one row per admitted request
--      (backend only: row security on, a backend_only policy for service_role as private.command_attempts has; SELECT, INSERT and DELETE
--      for service_role, nothing for any client role), and public.consume_mcp_rate() is consume_command_rate's algorithm for it: attempts
--      a minute old are deleted, at 60 it answers the milliseconds until the oldest is a minute old (at least 1) and records nothing,
--      otherwise it records the attempt and answers null. plpgsql, volatile, EXECUTE for service_role only.
--    Over a budget the Edge function answers HTTP 429 {ok:false, code:'rate-limited', retryAfterMs} and calls no store; a budget it
--    cannot read is unavailable (503). No other game number changes.
--
-- S-04. Marketplace buying from level 3 (Task 8). A fresh account could spend its 100 starting gold on another account's item listed at
--    100 and relist it at 2 for that account to buy back: the main account kept 93 gold per fresh account. Now buy-listing requires
--    the buyer's gladiator at level 3 or higher: private.market_command (16-launch-feedback.sql, its latest source) is restated with one
--    change, for buy-listing, right after the processing check (either party's world behind answers processing first), a buyer below level 3
--    answers {ok:false, code:'level-required'} (HTTP 409) before any receipt is written, so the same operation buys once the gladiator
--    reaches level 3. A committed receipt still replays first. Selling, listing, cancelling, the shops, prices, fees, limits and the 100
--    starting gold are unchanged; same signature, language, security invoker, search_path, revokes and grants.
--
-- S-06. The Game Info audit trail (Task 12). A save or publish (public.edit_game_info, 26-game-info.sql) kept only the current draft,
--    and an answer (public.review_feedback, 31-history-sellers.sql) only answered_via: nothing recorded who changed what. Now
--    private.game_info_audit keeps one append-only row per accepted save, publish and feedback answer, inserted by the function itself in
--    the same transaction after its last write: at_ms (database time, clock_timestamp()), actor (the editor's account; null for the MCP
--    credential), mcp, action ('save', 'publish' or 'answer'), tab ('wiki', 'future' or 'feedback'), version (the version after a save
--    or publish), feedback_id (an answer's item) and digest (SHA-256 of the UTF-8 jsonb text of the saved or published document, or of
--    the stored, trimmed answer). Never the content. A refusal (forbidden, invalid, conflict, not-found, unavailable), a read, a list, a
--    mark-read and a suggestion write no row. Both functions are restated from those latest sources with only that insert (same
--    signature, language, security invoker, search_path, revokes and grants). No foreign key (the trail outlives the accounts and the
--    feedback it names); its checks tie the caller kind to the actor, an answer to the feedback tab and its item, and a version to a
--    save or publish. Row security on with one policy, backend_insert (INSERT for service_role); INSERT for service_role only, nothing
--    else for any API role, so not even the backend reads a row; guard_frozen refuses an update or a delete, the owner's too. Editors'
--    actions by hand: a tiny table, kept.
--
-- S-07. Feedback text kept out of receipts (Task 14). The send-feedback receipt (public.send_feedback, 28-feedback-buyback.sql) kept the
--    whole command as its request, the text and the game details included, and receipts are immutable and owner-readable, so the text
--    outlived its feedback row. Now send_feedback is restated from that latest source with two changes (same signature, language,
--    security invoker, search_path, revokes and grants):
--    - The receipt's request is {kind:'send-feedback', operationId, category, textLength (char_length of the text as sent),
--      detailsLength (octet_length of the details' jsonb text, null without details)}; request_digest stays the SHA-256 of the UTF-8
--      jsonb text of the whole command.
--    - A replay compares that digest of the incoming command with the receipt's request_digest (another payload under the same
--      operation is conflict, the lengths play no part) instead of comparing the requests.
--    Receipts written before M38 stay as they are (immutable, private.guard_receipt): they keep the whole command, and their digest was
--    computed the same way, so they replay and conflict as before. That residual, and an unsalted digest that confirms a guessed text,
--    go to the privacy review. The result, the checks, the daily limit and the feedback row are unchanged.
--
-- Lock order (S-01): the three commands take the account lock (pg_advisory_xact_lock(hashtextextended(actor_id::text,0))) first, as before;
-- charge_free_change then writes the account's one budget row under that lock, before the gladiator update and the receipt.
-- S-02: the two history functions only read (no lock beyond their reads), as the views did.
-- S-03: consume_mcp_rate takes one transaction lock of its own (pg_advisory_xact_lock(hashtextextended('game-info-mcp',1))) and touches
-- only private.mcp_attempts; an editor's budget is consume_command_rate's own account lock (key 1). Each budget call is its own RPC
-- transaction, committed before the store's, so no lock is held across them.
-- S-04: no new lock; the level is read from the buyer's gladiator row market_command already holds (both account locks in gladiator
-- order, then both gladiator rows, as before).
-- S-06: no new lock; the audit row is inserted last, while the function holds the draft row (edit_game_info) or the feedback row
-- (review_feedback) it already locks, and the table has no foreign key or index beyond its primary key.
-- S-07: no new lock; send_feedback takes the account lock first, as before, and writes a smaller request.


-- S-01. Free changes: no receipt for a change that changes nothing, and 200 changes a game day.
create table if not exists private.free_changes (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  game_day bigint not null check (game_day >= 0),
  used integer not null check (used between 1 and 200)
);
alter table private.free_changes enable row level security;
revoke all on private.free_changes from public, anon, authenticated, service_role;
grant select, insert, update on private.free_changes to service_role;
drop policy if exists backend_only on private.free_changes;
create policy backend_only on private.free_changes to service_role using (true) with check (true);

-- private.charge_free_change(actor_id): counts one free change for the account in the current game day (planning time / 14,400,000,
-- whole days from 0), answering true; with no row, or a row of another game day, the count starts again at 1. At 200 it answers false
-- and writes nothing. Its caller holds the account lock. Backend only (EXECUTE for service_role).
create or replace function private.charge_free_change(actor_id uuid) returns boolean
language plpgsql volatile security invoker set search_path='' as $$
declare today bigint:=private.planning_now_ms()/14400000;
begin
  insert into private.free_changes as f(owner_id,game_day,used) values(charge_free_change.actor_id,today,1)
    on conflict (owner_id) do update set game_day=excluded.game_day,used=case when f.game_day=excluded.game_day then f.used+1 else 1 end
    where f.game_day<>excluded.game_day or f.used<200;
  return found;
end $$;
revoke all on function private.charge_free_change(uuid) from public,anon,authenticated;
grant execute on function private.charge_free_change(uuid) to service_role;

-- public.set_tournament_opt_in (09-tournaments.sql), unchanged except, after the processing refusal: the flag it already has is
-- {ok:true, value} with no receipt and no charge, and a change over the day's budget is daily-limit.
create or replace function public.set_tournament_opt_in(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; now_ms bigint;
  receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=set_tournament_opt_in.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['enabled','kind','operationId']
    or c->>'kind' is distinct from 'set-tournament-opt-in' or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'enabled') is distinct from 'boolean' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  -- A transient processing result is not retained: after catch-up this exact operation applies to later tournaments.
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  -- S-01: the flag it already has changes nothing: today's value, no receipt and no charge.
  if g.tournament_opt_in is not distinct from (c->>'enabled')::boolean then
    return jsonb_build_object('ok',true,'value',jsonb_build_object('enabled',c->'enabled','receivedAtMs',now_ms));
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  update public.gladiators set tournament_opt_in=(c->>'enabled')::boolean where id=g.id and tournament_opt_in is distinct from (c->>'enabled')::boolean;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('enabled',c->'enabled','receivedAtMs',now_ms));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.set_tournament_opt_in(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.set_tournament_opt_in(uuid,uuid,jsonb) to service_role;

-- public.change_appearance (18-messages.sql), unchanged except, after the not-found refusal: the look it already has (jsonb equality,
-- so key order does not matter) is {ok:true, value} with no receipt and no charge, and a change over the day's budget is daily-limit.
create or replace function public.change_appearance(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; now_ms bigint;
  receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=change_appearance.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['appearance','kind','operationId']
    or c->>'kind' is distinct from 'change-appearance' or c->>'operationId' is distinct from operation_id::text
    or not private.valid_appearance(c->'appearance') then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  -- S-01: the look it already has changes nothing: today's value, no receipt and no charge.
  if g.appearance is not distinct from c->'appearance' then
    return jsonb_build_object('ok',true,'value',jsonb_build_object('appearance',c->'appearance','receivedAtMs',now_ms));
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  update public.gladiators set appearance=c->'appearance' where id=g.id and appearance is distinct from c->'appearance';
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('appearance',c->'appearance','receivedAtMs',now_ms));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.change_appearance(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.change_appearance(uuid,uuid,jsonb) to service_role;

-- public.wear_title (22-titles.sql), unchanged except, after the unheld-title refusal: the title it already wears (none included) is
-- {ok:true, value} with no receipt and no charge, and a change over the day's budget is daily-limit.
create or replace function public.wear_title(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; wanted text; now_ms bigint;
  receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=wear_title.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  -- Each term is true or false, never null (a null term would let the OR chain fall through).
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['kind','operationId','titleId']
    or c->>'kind' is distinct from 'wear-title' or c->>'operationId' is distinct from operation_id::text
    or coalesce(jsonb_typeof(c->'titleId') not in ('null','string'),true)
    or coalesce(c->>'titleId' !~ '^[a-z][a-z-]{1,30}$',false) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  wanted:=c->>'titleId';
  if wanted is not null and not exists(select 1 from public.gladiator_titles t where t.gladiator_id=g.id and t.title_id=wanted) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  now_ms:=private.planning_now_ms();
  -- S-01: the title it already wears (none included) changes nothing: today's value, no receipt and no charge.
  if g.worn_title is not distinct from wanted then
    return jsonb_build_object('ok',true,'value',jsonb_build_object('titleId',wanted,'receivedAtMs',now_ms));
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  update public.gladiators set worn_title=wanted where id=g.id and worn_title is distinct from wanted;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('titleId',wanted,'receivedAtMs',now_ms));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.wear_title(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.wear_title(uuid,uuid,jsonb) to service_role;

-- S-02. Bounded history reads: one gladiator's page (20 rows at most) and its counts, through two functions; the views closed to clients.
-- public.gladiator_history_page(gladiator_id, history_kind, after_ms, after_entry): the rows of public.gladiator_history_reads (SQL31) for
-- one gladiator and one kind, every column but gladiator_id, newest first by fought_at_ms and then by entry_id, after the cursor's row,
-- 20 at most. The view's query, restated with the gladiator and the kind applied inside each branch (an invoker function cannot read a
-- view its caller has no SELECT on, and a definer is an audit finding). One change: the view's clock, clock_timestamp() (volatile), is
-- read as statement_timestamp() (stable), because a STABLE function may not evaluate a volatile expression (db lint: "routine is
-- marked as STABLE, but expression is VOLATILE") and STABLE is what lets the Data API serve the call by GET. A row that falls due, or
-- a replay that lapses, within the request's own milliseconds shows on the next read; the reader's row security beneath still applies.
-- Refused with 22023 (HTTP 400): no gladiator id, a kind other than arena, tournament or expedition, half a cursor, or a cursor id over
-- 80 characters.
create or replace function public.gladiator_history_page(gladiator_id uuid, history_kind text, after_ms bigint default null,
  after_entry text default null)
returns table(kind text, entry_id text, activity_id uuid, fought_at_ms bigint, settled_at_ms bigint, result text, success boolean,
  replay_expires_at_ms bigint, arena_mode text, league text, tournament_id text, round text, place integer, expedition_id text,
  opponent jsonb)
language plpgsql stable security invoker set search_path='' as $$
#variable_conflict use_column
begin
  if gladiator_history_page.gladiator_id is null then
    raise exception using errcode='22023', message='history: a gladiator id is required';
  end if;
  if coalesce(history_kind not in ('arena','tournament','expedition'),true) then
    raise exception using errcode='22023', message='history: the kind is arena, tournament or expedition';
  end if;
  if (after_ms is null)<>(after_entry is null) then
    raise exception using errcode='22023', message='history: a cursor needs both after_ms and after_entry';
  end if;
  if char_length(after_entry)>80 then
    raise exception using errcode='22023', message='history: a cursor id is at most 80 characters';
  end if;
  return query
  select h.kind,h.entry_id,h.activity_id,h.fought_at_ms,h.settled_at_ms,h.result,h.success,h.replay_expires_at_ms,h.arena_mode,h.league,
    h.tournament_id,h.round,h.place,h.expedition_id,h.opponent
  from (
    select d.gladiator_id,d.kind,d.activity_id::text as entry_id,d.activity_id,d.fought_at_ms,r.reveal_at_ms as settled_at_ms,
      r.summary->>'result' as result,(r.summary->'success')='true'::jsonb as success,
      case when k.kept then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric::bigint end as replay_expires_at_ms,
      case when d.kind='arena' and r.summary->>'arenaMode'='unranked' then 'unranked' end as arena_mode,
      d.league,null::text as tournament_id,null::text as round,null::integer as place,d.expedition_id,
      -- The bout's other participant, while the replay is kept: exactly two, exactly one of them this gladiator (an NPC has no id).
      case when k.kept and d.kind='arena' then (select case when jsonb_array_length(l.ps)=2
          and (select count(*) from jsonb_array_elements(l.ps) q where q->>'gladiatorId'=d.gladiator_id::text)=1 then
          (select jsonb_build_object('name',q->>'name','npc',q->>'gladiatorId' is null)
            ||case when r.summary->>'arenaMode'='unranked' and q->>'gladiatorId' is not null and q->>'botTeam'='ludus-nimbus'
              then jsonb_build_object('botTeam','ludus-nimbus') else '{}'::jsonb end
            from jsonb_array_elements(l.ps) q where q->>'gladiatorId' is distinct from d.gladiator_id::text
              and jsonb_typeof(q->'name')='string' and q->>'name'<>'' limit 1) end
        from (select s.stage->'battleLog'->'participants' as ps from public.activity_stages s
          where s.activity_id=d.activity_id and s.stage->>'kind'='bout' and jsonb_typeof(s.stage->'battleLog'->'participants')='array'
            and s.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
          order by s.ordinal desc limit 1) l) end as opponent
    from public.result_details d
    join public.recent_results r on r.activity_id=d.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    cross join lateral (select coalesce(r.summary->'replayExpiry'->>'state'='available' and case when jsonb_typeof(r.summary->'replayExpiry'->'expiresAtMs')='number'
      then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric>floor(extract(epoch from statement_timestamp())*1000) else false end,false) as kept) k
    where d.gladiator_id=gladiator_history_page.gladiator_id and d.kind=history_kind
    union all
    select p.gladiator_id,'tournament',b.bout_id,p.activity_id,b.reveal_at_ms,r.reveal_at_ms,
      case when b.result->>'winnerId'=p.gladiator_id::text then 'victory' else 'defeat' end,b.result->>'winnerId'=p.gladiator_id::text,
      case when k.kept then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric::bigint end,
      null::text,v.league,p.tournament_id,
      case when jsonb_typeof(v.bracket->'rounds')<>'number' then 'Round '||b.round
        when b.round=(v.bracket->>'rounds')::integer then 'Final' when b.round=(v.bracket->>'rounds')::integer-1 then 'Semifinal'
        when b.round=(v.bracket->>'rounds')::integer-2 then 'Quarterfinal' else 'Round '||b.round end,
      p.place,null::text,
      case when k.kept then (select jsonb_build_object('name',q->>'name','npc',false) from jsonb_array_elements(b.result->'participants') q
        where q->>'gladiatorId' is distinct from p.gladiator_id::text and jsonb_typeof(q->'name')='string' and q->>'name'<>'' limit 1) end
    from public.tournament_placements p
    join public.recent_results r on r.activity_id=p.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    join public.tournament_views v on v.id=p.tournament_id
    join public.tournament_bout_results b on b.tournament_id=p.tournament_id and b.result->>'bye'='false'
      and b.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
      and case when jsonb_typeof(b.result->'participants')='array' then jsonb_array_length(b.result->'participants')=2 else false end
      and b.result->'participants' @> jsonb_build_array(jsonb_build_object('gladiatorId',p.gladiator_id))
    cross join lateral (select coalesce(r.summary->'replayExpiry'->>'state'='available' and case when jsonb_typeof(r.summary->'replayExpiry'->'expiresAtMs')='number'
      then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric>floor(extract(epoch from statement_timestamp())*1000) else false end,false) as kept) k
    where p.gladiator_id=gladiator_history_page.gladiator_id and history_kind='tournament'
  ) h
  where after_ms is null or h.fought_at_ms<after_ms or (h.fought_at_ms=after_ms and h.entry_id>after_entry)
  order by h.fought_at_ms desc,h.entry_id
  limit 20;
end $$;
revoke all on function public.gladiator_history_page(uuid,text,bigint,text) from public,anon,authenticated,service_role;
grant execute on function public.gladiator_history_page(uuid,text,bigint,text) to anon,authenticated,service_role;

-- public.gladiator_history_tally(gladiator_id): one gladiator's row of public.gladiator_history_counts (SQL31) without the id, how many
-- history rows of each kind and how many of them were won; exactly one row (zeros without history). The counts view's query, restated
-- for that gladiator, its clock read as statement_timestamp() as in the page. Refused with 22023 (HTTP 400) without a gladiator id.
create or replace function public.gladiator_history_tally(gladiator_id uuid)
returns table(arena bigint, arena_won bigint, tournament bigint, tournament_won bigint, expedition bigint, expedition_won bigint)
language plpgsql stable security invoker set search_path='' as $$
#variable_conflict use_column
begin
  if gladiator_history_tally.gladiator_id is null then
    raise exception using errcode='22023', message='history: a gladiator id is required';
  end if;
  return query
  select count(*) filter (where x.kind='arena'),count(*) filter (where x.kind='arena' and x.won),
    count(*) filter (where x.kind='tournament'),count(*) filter (where x.kind='tournament' and x.won),
    count(*) filter (where x.kind='expedition'),count(*) filter (where x.kind='expedition' and x.won)
  from (
    select d.kind,r.summary->>'result'='victory' as won
    from public.result_details d
    join public.recent_results r on r.activity_id=d.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    where d.gladiator_id=gladiator_history_tally.gladiator_id
    union all
    select 'tournament',b.result->>'winnerId'=p.gladiator_id::text
    from public.tournament_placements p
    join public.recent_results r on r.activity_id=p.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    join public.tournament_bout_results b on b.tournament_id=p.tournament_id and b.result->>'bye'='false'
      and b.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
      and case when jsonb_typeof(b.result->'participants')='array' then jsonb_array_length(b.result->'participants')=2 else false end
      and b.result->'participants' @> jsonb_build_array(jsonb_build_object('gladiatorId',p.gladiator_id))
    where p.gladiator_id=gladiator_history_tally.gladiator_id
  ) x;
end $$;
revoke all on function public.gladiator_history_tally(uuid) from public,anon,authenticated,service_role;
grant execute on function public.gladiator_history_tally(uuid) to anon,authenticated,service_role;

-- The views stay as SQL31 defined them, for the backend (service_role keeps SELECT); clients read through the two functions.
revoke select on public.gladiator_history_reads,public.gladiator_history_counts from anon,authenticated;

-- S-03. Game Info rate budgets: the MCP credential's own 60 requests a rolling minute (an editor's requests are charged to the account's
-- command budget, public.consume_command_rate, by the game-info Edge function; no SQL change for that).
create table if not exists private.mcp_attempts (
  id bigint generated always as identity primary key,
  attempted_at timestamptz not null default clock_timestamp()
);
create index if not exists mcp_attempts_time_idx on private.mcp_attempts(attempted_at);
alter table private.mcp_attempts enable row level security;
revoke all on private.mcp_attempts from public, anon, authenticated, service_role;
grant select, insert, delete on private.mcp_attempts to service_role;
drop policy if exists backend_only on private.mcp_attempts;
create policy backend_only on private.mcp_attempts to service_role using (true) with check (true);

-- public.consume_mcp_rate(): consume_command_rate's algorithm (24-dungeons.sql) for the one MCP credential, under its own transaction
-- lock. Null admits (the attempt is recorded); a positive result is the retry delay in milliseconds (nothing is recorded).
create or replace function public.consume_mcp_rate() returns integer
language plpgsql volatile security invoker set search_path='' as $$
declare now_at timestamptz; oldest timestamptz; attempts integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('game-info-mcp',1));
  now_at := clock_timestamp();
  delete from private.mcp_attempts a where a.attempted_at <= now_at-interval '1 minute';
  select count(*), min(a.attempted_at) into attempts, oldest from private.mcp_attempts a;
  if attempts >= 60 then return greatest(1,ceil(extract(epoch from (oldest+interval '1 minute'-now_at))*1000)::integer); end if;
  insert into private.mcp_attempts(attempted_at) values(now_at);
  return null;
end $$;
revoke all on function public.consume_mcp_rate() from public,anon,authenticated;
grant execute on function public.consume_mcp_rate() to service_role;

-- S-04. Marketplace buying from level 3: private.market_command restated from 16-launch-feedback.sql with the level check only.
create or replace function private.market_command(actor_id uuid,operation_id uuid,input jsonb,kind text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prep jsonb:=input->'prepared'; prior public.operation_receipts%rowtype;
  g public.gladiators%rowtype; s public.gladiators%rowtype; w public.wallets%rowtype; sw public.wallets%rowtype;
  l private.market_listings%rowtype; offered jsonb; result jsonb; err text; receipt uuid:=gen_random_uuid(); sale_receipt uuid:=gen_random_uuid();
  sale_request jsonb; target uuid; listing uuid; price bigint; fee bigint; now_ms bigint; buyer_gid uuid; seller_gid uuid; seller_owner uuid;
  listed_item uuid; account record; available numeric; baseline numeric; next_peak numeric;
  uuid_shape constant text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' or kind is null
    or kind not in ('create-listing','cancel-listing','buy-listing') then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if kind='buy-listing' then
    -- Unlocked reads choose the lock set only (a listing's seller and item never change); all else is read under the locks.
    select x.id into buyer_gid from public.gladiators x where x.owner_id=actor_id;
    if jsonb_typeof(c->'listingId')='string' and c->>'listingId' ~ uuid_shape then
      select m.seller_gladiator_id,x.owner_id,m.item_id into seller_gid,seller_owner,listed_item
        from private.market_listings m join public.gladiators x on x.id=m.seller_gladiator_id where m.id=(c->>'listingId')::uuid;
    end if;
  end if;
  if buyer_gid is not null and seller_gid is not null then
    -- Both account locks in gladiator order, as boundary_start takes every member's: a purchase cannot deadlock a boundary.
    for account in select x.owner from (values (buyer_gid,actor_id),(seller_gid,seller_owner)) x(gid,owner) order by x.gid loop
      perform pg_advisory_xact_lock(hashtextextended(account.owner::text,0));
    end loop;
  else
    perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  end if;
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=market_command.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;

  -- Shape: invalid, never recorded. Whole prices from 2 to 1,000,000,000 (Decision 2; the lowest price 2 is launch feedback's).
  if c->>'kind' is distinct from kind or c->>'operationId' is distinct from operation_id::text then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if kind='create-listing' then
    if (select count(*) from jsonb_object_keys(c))<>4 or not(c ?& array['kind','operationId','itemId','price'])
      or jsonb_typeof(c->'itemId') is distinct from 'string' or c->>'itemId' !~ uuid_shape
      or jsonb_typeof(c->'price') is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if (c->>'price')::numeric not between 2 and 1000000000 or trunc((c->>'price')::numeric)<>(c->>'price')::numeric then
      return jsonb_build_object('ok',false,'code','invalid'); end if;
    target:=(c->>'itemId')::uuid; price:=(c->>'price')::bigint;
  else
    if (select count(*) from jsonb_object_keys(c))<>3 or not(c ?& array['kind','operationId','listingId'])
      or jsonb_typeof(c->'listingId') is distinct from 'string' or c->>'listingId' !~ uuid_shape then
      return jsonb_build_object('ok',false,'code','invalid'); end if;
    listing:=(c->>'listingId')::uuid;
  end if;
  if kind='buy-listing' then
    -- Decision 8: the backend's historical-strength preparation for the buyer, checked against the baseline below.
    if jsonb_typeof(prep) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if (select count(*) from jsonb_object_keys(prep))<>2 or jsonb_typeof(prep->'baselinePeakStrength') is distinct from 'number'
      or jsonb_typeof(prep->'nextPeakStrength') is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    baseline:=(prep->>'baselinePeakStrength')::numeric; next_peak:=(prep->>'nextPeakStrength')::numeric;
    if baseline<0 or next_peak<baseline or next_peak>9007199254740991 or trunc(next_peak*100)<>next_peak*100 then
      return jsonb_build_object('ok',false,'code','invalid'); end if;
    if buyer_gid is null then return jsonb_build_object('ok',false,'code','not-found'); end if;
  end if;

  if kind='buy-listing' and seller_gid is not null then
    for account in select x.gid from (values (buyer_gid),(seller_gid)) x(gid) group by x.gid order by x.gid loop
      perform 1 from public.gladiators where id=account.gid for update;
    end loop;
    for account in select x.gid from (values (buyer_gid),(seller_gid)) x(gid) group by x.gid order by x.gid loop
      perform 1 from public.wallets where gladiator_id=account.gid for update;
    end loop;
    select * into g from public.gladiators where id=buyer_gid;
    select * into s from public.gladiators where id=seller_gid;
    select * into w from public.wallets where gladiator_id=buyer_gid;
    select * into sw from public.wallets where gladiator_id=seller_gid;
    -- The listed item only while the seller still owns it: a sold item belongs to an account whose lock is not held here.
    perform 1 from public.item_instances where gladiator_id=buyer_gid or (id=listed_item and gladiator_id=seller_gid) order by id for update;
    perform 1 from private.market_listings where id=listing for update;
  else
    select * into g from public.gladiators where owner_id=actor_id for update;
    if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
    select * into w from public.wallets where gladiator_id=g.id for update;
    perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  end if;
  now_ms:=private.planning_now_ms();
  -- A transient processing result is not retained: this exact operation may succeed after catch-up (either party, for a buy).
  if g.processed_slot_index<now_ms/4800000 or (s.id is not null and s.processed_slot_index<now_ms/4800000) then
    return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000);
  end if;
  -- S-04 (2.0): buying from another player needs the buyer's gladiator at level 3 or higher. Decided after the processing check and
  -- before any receipt: the refusal is not retained, so the same operation buys once the gladiator reaches level 3.
  if kind='buy-listing' and g.level<3 then return jsonb_build_object('ok',false,'code','level-required'); end if;
  if kind<>'buy-listing' then perform private.expire_seller_listings(g.id,now_ms);
  elsif s.id is not null then perform private.expire_seller_listings(s.id,now_ms); end if;

  if kind='create-listing' then
    select i.item into offered from public.item_instances i where i.id=target and i.gladiator_id=g.id;
    if not found then err:='not-found';
    elsif offered->'reservation' is distinct from 'null'::jsonb or exists(select 1 from public.pending_build_items p where p.item_id=target)
      or offered->>'binding' is distinct from 'tradable' or offered->>'origin' is not distinct from 'renown' then err:='invalid';
    elsif (select count(*) from private.market_listings m where m.seller_gladiator_id=g.id and m.status='open')>=5 then err:='invalid';
    else
      listing:=gen_random_uuid();
      result:=jsonb_build_object('listingId',listing,'expiresAtMs',now_ms+604800000);
    end if;
  else
    -- Only the seller's own listing row is locked by a cancel; a buy already holds its listing row.
    if kind='cancel-listing' then select * into l from private.market_listings m where m.id=listing and m.seller_gladiator_id=g.id for update;
    elsif s.id is not null then select * into l from private.market_listings m where m.id=listing; end if;
    if l.id is null then err:='not-found';
    elsif l.status='sold' then err:='sold';
    elsif l.status='expired' then err:='expired';
    elsif l.status<>'open' then err:='not-found';
    elsif kind='cancel-listing' then result:=jsonb_build_object('listingId',l.id,'itemId',l.item_id);
    elsif l.seller_gladiator_id=g.id then err:='invalid';
    elsif (select count(*) from public.item_instances where gladiator_id=g.id)>=60 then err:='inventory-full';
    else
      -- 5 % floored, at least 1 gold (launch feedback): no sale moves money for free.
      fee:=greatest(1,l.price*5/100);
      select w.money-coalesce(sum(r.money),0) into available from public.reservations r where r.gladiator_id=g.id and r.status='held';
      if l.price>available then err:='insufficient-funds';
      elsif sw.money::numeric+(l.price-fee)>9007199254740991 then err:='invalid';
      elsif baseline<>g.peak_strength then err:='conflict';
      else result:=jsonb_build_object('listingId',l.id,'itemId',l.item_id,'price',l.price,'fee',fee);
      end if;
    end if;
  end if;

  result:=case when err is null then jsonb_build_object('ok',true,'receiptId',receipt,'value',result) else jsonb_build_object('ok',false,'code',err) end;
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  if err is not null then return result; end if;
  if kind='create-listing' then
    insert into private.market_listings(id,seller_gladiator_id,item_id,price,listed_at_ms,expires_at_ms,status)
      values(listing,g.id,target,price,now_ms,now_ms+604800000,'open');
    update public.item_instances set item=jsonb_set(item,'{reservation}',jsonb_build_object('kind','listing','referenceId',listing)) where id=target;
    insert into public.market_offers(id,seller_gladiator_id,seller_name,item,price,listed_at_ms,expires_at_ms)
      values(listing,g.id,g.name,jsonb_build_object('catalogId',offered->'catalogId','catalogVersion',offered->'catalogVersion','tier',offered->'tier',
        'rarity',offered->'rarity','stats',offered->'stats','quantity',offered->'quantity'),price,now_ms,now_ms+604800000);
  elsif kind='cancel-listing' then
    perform private.market_close_listing(l.id,'cancelled',receipt);
  else
    sale_request:=jsonb_build_object('kind','market-sale','listingId',l.id);
    insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
      values(s.owner_id,gen_random_uuid(),sale_receipt,s.id,sale_request,sha256(convert_to(sale_request::text,'UTF8')),
        jsonb_build_object('ok',true,'receiptId',sale_receipt,'value',jsonb_build_object('listingId',l.id,'itemId',l.item_id,'price',l.price,'fee',fee,
          'moneyCredit',l.price-fee)));
    update public.wallets set money=money-l.price where gladiator_id=g.id;
    update public.wallets set money=money+(l.price-fee) where gladiator_id=s.id;
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
      values(g.id,receipt,-l.price,0,'market-purchase'),(s.id,sale_receipt,l.price-fee,0,'market-sale');
    -- Two UPDATEs (guard_reserved_item): release the listing reservation, then move the owner and item.ownerId together.
    update public.item_instances set item=jsonb_set(item,'{reservation}','null')
      where id=l.item_id and gladiator_id=s.id and item->'reservation'=jsonb_build_object('kind','listing','referenceId',l.id)
        and item->>'binding'='tradable' and item->>'origin' is distinct from 'renown';
    if not found then raise exception 'listed item unavailable'; end if;
    update public.item_instances set gladiator_id=g.id,item=jsonb_set(item,'{ownerId}',to_jsonb(g.id::text)) where id=l.item_id;
    update private.market_listings set status='sold',terminal_receipt_id=receipt,buyer_gladiator_id=g.id where id=l.id;
    delete from public.market_offers where id=l.id;
    update public.gladiators set peak_strength=next_peak where id=g.id and peak_strength<>next_peak;
  end if;
  return result;
end $$;
revoke all on function private.market_command(uuid,uuid,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function private.market_command(uuid,uuid,jsonb,text) to service_role;


-- S-06. The Game Info audit trail: one row per accepted save, publish and feedback answer, in the same transaction; never the content.
create table if not exists private.game_info_audit (
  id bigint generated always as identity primary key,
  at_ms bigint not null check (at_ms >= 0),
  actor uuid,
  mcp boolean not null,
  action text not null check (action in ('save','publish','answer')),
  tab text not null check (tab in ('wiki','future','feedback')),
  version integer,
  feedback_id bigint,
  digest bytea not null check (octet_length(digest) = 32),
  constraint game_info_audit_caller_check check ((actor is null) = mcp),
  constraint game_info_audit_answer_tab_check check ((action = 'answer') = (tab = 'feedback')),
  constraint game_info_audit_answer_item_check check ((action = 'answer') = (feedback_id is not null)),
  constraint game_info_audit_answer_version_check check ((action = 'answer') = (version is null))
);
alter table private.game_info_audit enable row level security;
revoke all on private.game_info_audit from public, anon, authenticated, service_role;
grant insert on private.game_info_audit to service_role;
drop policy if exists backend_insert on private.game_info_audit;
create policy backend_insert on private.game_info_audit for insert to service_role with check (true);
drop trigger if exists guard_frozen on private.game_info_audit;
create trigger guard_frozen before update or delete on private.game_info_audit for each row execute function private.guard_frozen();

-- public.edit_game_info (26-game-info.sql), unchanged except, after the draft is written: the accepted save's or publish's audit row
-- (a publish's digest is the published document's). Every refusal returns before it; a read writes none.
create or replace function public.edit_game_info(actor_id uuid, mcp boolean, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  action text := input->>'action';
  target_tab text := input->>'tab';
  requested_version numeric;
  current_version integer;
  next_version integer;
  current_document jsonb;
begin
  if mcp is true then
    if actor_id is not null or action = 'publish' then return '{"ok":false,"code":"forbidden"}'::jsonb; end if;
  elsif mcp is distinct from false or actor_id is null
    or not exists (select 1 from private.game_info_editors e where e.user_id = actor_id) then
    return '{"ok":false,"code":"forbidden"}'::jsonb;
  end if;
  if jsonb_typeof(input) is distinct from 'object' or coalesce(target_tab, '') not in ('wiki', 'future')
    or coalesce(action, '') not in ('read', 'save', 'publish') then return '{"ok":false,"code":"invalid"}'::jsonb; end if;

  if action = 'read' then
    if input - array['action', 'tab'] <> '{}'::jsonb then return '{"ok":false,"code":"invalid"}'::jsonb; end if;
    select d.version, d.document into current_version, current_document from private.game_info_drafts d where d.tab = target_tab;
    if not found then return '{"ok":false,"code":"unavailable"}'::jsonb; end if;
    return jsonb_build_object('ok', true, 'version', current_version, 'document', current_document);
  end if;

  if not private.safe_integer(input->'expectedVersion', 0) then return '{"ok":false,"code":"invalid"}'::jsonb; end if;
  requested_version := (input->>'expectedVersion')::numeric;
  if requested_version > 2147483647 then return '{"ok":false,"code":"invalid"}'::jsonb; end if;
  if action = 'save' then
    if input - array['action', 'tab', 'expectedVersion', 'document'] <> '{}'::jsonb
      or not private.valid_game_info_document(target_tab, input->'document') then return '{"ok":false,"code":"invalid"}'::jsonb; end if;
  elsif input - array['action', 'tab', 'expectedVersion'] <> '{}'::jsonb then
    return '{"ok":false,"code":"invalid"}'::jsonb;
  end if;

  select d.version, d.document into current_version, current_document from private.game_info_drafts d where d.tab = target_tab for update;
  if not found or current_version = 2147483647 then return '{"ok":false,"code":"unavailable"}'::jsonb; end if;
  if current_version <> requested_version then return '{"ok":false,"code":"conflict"}'::jsonb; end if;
  next_version := current_version + 1;

  if action = 'save' then
    current_document := input->'document';
  else
    update public.game_info_reads set version = next_version, document = current_document where tab = target_tab;
    if not found then return '{"ok":false,"code":"unavailable"}'::jsonb; end if;
  end if;
  update private.game_info_drafts set version = next_version, document = current_document where tab = target_tab;
  -- S-06: the accepted save or publish, in the same transaction: the caller, the tab, the version after it and the document's digest.
  insert into private.game_info_audit(at_ms, actor, mcp, action, tab, version, digest)
    values (floor(extract(epoch from clock_timestamp()) * 1000)::bigint, actor_id, mcp, action, target_tab, next_version,
      sha256(convert_to(current_document::text, 'UTF8')));
  return jsonb_build_object('ok', true, 'version', next_version, 'document', current_document);
end $$;
revoke all on function public.edit_game_info(uuid,boolean,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.edit_game_info(uuid,boolean,jsonb) to service_role;

-- public.review_feedback (31-history-sellers.sql), unchanged except, after the item is marked answered: the answer's audit row (only an
-- editor answers, so mcp is false). Every refusal returns before it; a list, a mark-read and a suggestion write none.
create or replace function public.review_feedback(actor_id uuid, mcp boolean, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare act text:=input->>'action'; wanted text; f public.feedback%rowtype; items jsonb; reply text; heading text; teaser text;
  blocks jsonb; posted bigint; now_ms bigint; approved boolean;
begin
  -- The caller first: the MCP credential (no account) never answers; an editor never suggests; anyone else nothing.
  if mcp is true then
    if actor_id is not null or act='answer' then return '{"ok":false,"code":"forbidden"}'::jsonb; end if;
  elsif mcp is distinct from false or actor_id is null or not exists(select 1 from private.game_info_editors e where e.user_id=actor_id)
    or act='suggest' then
    return '{"ok":false,"code":"forbidden"}'::jsonb;
  end if;
  if jsonb_typeof(input) is distinct from 'object' or input->>'tab' is distinct from 'feedback' then
    return '{"ok":false,"code":"invalid"}'::jsonb;
  end if;
  if act='list' then
    wanted:=input->>'filter';
    if input-array['tab','action','filter']<>'{}'::jsonb or jsonb_typeof(input->'filter') is distinct from 'string'
      or wanted not in ('new','answered','all') then return '{"ok":false,"code":"invalid"}'::jsonb; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'category',x.category,'text',x.text,'details',x.details,'status',x.status,
        'createdAtMs',x.created_at_ms,'gladiatorName',x.name,'answer',x.answer,'answeredAtMs',x.answered_at_ms,'answeredVia',x.answered_via,
        'suggestion',x.suggested_answer,'suggestedAtMs',x.suggested_at_ms) order by x.id desc),'[]'::jsonb)
      into items
      from (select b.id,b.category,b.text,b.details,b.status,b.created_at_ms,g.name,b.answer,b.answered_at_ms,b.answered_via,b.suggested_answer,
          b.suggested_at_ms from public.feedback b
        left join public.gladiators g on g.id=b.gladiator_id where wanted='all' or b.status=wanted order by b.id desc limit 100) x;
    return jsonb_build_object('ok',true,'items',items,'newCount',(select count(*) from public.feedback b where b.status='new'));
  end if;
  -- M37: an approval names the suggestion it approves by its time (fromSuggestion and suggestedAtMs together, or neither).
  if coalesce(act not in ('mark-read','answer','suggest'),true) or not private.safe_integer(input->'id',1)
    or input-(case act when 'answer' then array['tab','action','id','text','fromSuggestion','suggestedAtMs'] when 'suggest' then array['tab','action','id','text']
      else array['tab','action','id'] end)<>'{}'::jsonb
    or (act='answer' and input ? 'fromSuggestion' and input->'fromSuggestion' is distinct from 'true'::jsonb)
    or (act='answer' and (input ? 'fromSuggestion')<>(input ? 'suggestedAtMs'))
    or (act='answer' and input ? 'suggestedAtMs' and not private.safe_integer(input->'suggestedAtMs')) then
    return '{"ok":false,"code":"invalid"}'::jsonb;
  end if;
  approved:=(act='answer' and input ? 'fromSuggestion');
  if act in ('answer','suggest') then
    if jsonb_typeof(input->'text') is distinct from 'string' then return '{"ok":false,"code":"invalid"}'::jsonb; end if;
    reply:=regexp_replace(input->>'text','^[[:space:]]+|[[:space:]]+$','','g');
    if char_length(reply) not between 1 and 2000 then return '{"ok":false,"code":"invalid"}'::jsonb; end if;
  end if;
  select * into f from public.feedback b where b.id=(input->>'id')::bigint for update;
  if not found then return '{"ok":false,"code":"not-found"}'::jsonb; end if;
  if act='mark-read' then
    update public.feedback b set status='read' where b.id=f.id and b.status='new';
    return jsonb_build_object('ok',true,'id',f.id,'status',case when f.status='new' then 'read' else f.status end);
  end if;
  -- M37: the approved suggestion must still be the one the owner saw (Claude may have replaced it since the list was read).
  if f.status='answered' or (approved and (f.suggested_answer is null
    or f.suggested_at_ms is distinct from (input->>'suggestedAtMs')::bigint)) then return '{"ok":false,"code":"conflict"}'::jsonb; end if;
  if act='suggest' then
    now_ms:=private.planning_now_ms();
    update public.feedback b set suggested_answer=reply,suggested_at_ms=now_ms where b.id=f.id;
    return jsonb_build_object('ok',true,'id',f.id,'status',f.status,'suggestedAtMs',now_ms);
  end if;
  heading:=case f.category when 'bug' then 'Answer to your bug report' when 'idea' then 'Answer to your idea'
    when 'balance' then 'Answer to your balance report' else 'Answer to your feedback' end;
  teaser:=regexp_replace(reply,'[[:space:]]+',' ','g');
  if char_length(teaser)>140 then teaser:=left(teaser,139)||'…'; end if;
  with lines as (
    select row_number() over (order by s.n) as n,s.line from (
      select t.n,regexp_replace(t.line,'^[[:space:]]+|[[:space:]]+$','','g') as line
      from regexp_split_to_table(reply,'\n') with ordinality t(line,n)) s
    where s.line<>'')
  select jsonb_agg(jsonb_build_object('p',p.line) order by p.n) into blocks from (
    select l.n,l.line from lines l where l.n<20
    union all
    select 20,string_agg(l.line,' ' order by l.n) from lines l where l.n>=20 having count(*)>0) p;
  now_ms:=private.planning_now_ms();
  insert into public.game_messages(kind,title,preview,body,published_at_ms,recipient_id)
    values('team-reply',heading,teaser,blocks,now_ms,f.owner_id) returning id into posted;
  update public.feedback b set status='answered',answer=reply,answered_at_ms=now_ms,answer_message_id=posted,
    answered_via=case when approved then 'claude-approved' else 'owner' end,suggested_answer=null,suggested_at_ms=null where b.id=f.id;
  -- S-06: the accepted answer, in the same transaction: the editor, the item and the stored (trimmed) answer's digest.
  insert into private.game_info_audit(at_ms,actor,mcp,action,tab,feedback_id,digest)
    values(floor(extract(epoch from clock_timestamp())*1000)::bigint,actor_id,false,'answer','feedback',f.id,sha256(convert_to(reply,'UTF8')));
  return jsonb_build_object('ok',true,'id',f.id,'status','answered','messageId',posted);
end $$;
revoke all on function public.review_feedback(uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.review_feedback(uuid,boolean,jsonb) to service_role;

-- S-07. Feedback text kept out of receipts: public.send_feedback restated from 28-feedback-buyback.sql with the two changes only.
create or replace function public.send_feedback(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; gid uuid; now_ms bigint; day_start bigint; sent bigint;
  trimmed text; attached jsonb; posted bigint; receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=send_feedback.operation_id;
  if found then
    -- S-07: the digest decides (since M38 the request holds lengths, not the text; a receipt written before keeps the whole command,
    -- and its digest was computed as below).
    if prior.request_digest<>sha256(convert_to(c::text,'UTF8')) then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  -- Each term is true or false, never null (a null term would let the OR chain fall through).
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['category','details','kind','operationId','text']
    or c->>'kind' is distinct from 'send-feedback' or c->>'operationId' is distinct from operation_id::text
    or coalesce(c->>'category' not in ('bug','idea','balance','other'),true) or jsonb_typeof(c->'text') is distinct from 'string'
    or coalesce(jsonb_typeof(c->'details') not in ('null','object'),true) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  trimmed:=regexp_replace(c->>'text','^[[:space:]]+|[[:space:]]+$','','g');
  attached:=case when c->'details'='null'::jsonb then null else c->'details' end;
  if char_length(trimmed) not between 10 and 1000 or (attached is not null and not private.valid_feedback_details(attached)) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select g.id into gid from public.gladiators g where g.owner_id=actor_id;
  now_ms:=private.planning_now_ms();
  day_start:=now_ms-now_ms%14400000;
  select count(*) into sent from public.feedback f where f.owner_id=actor_id and f.created_at_ms>=day_start and f.created_at_ms<day_start+14400000;
  if sent>=5 then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  insert into public.feedback(owner_id,gladiator_id,category,text,details,created_at_ms)
    values(actor_id,gid,c->>'category',trimmed,attached,now_ms) returning id into posted;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('feedbackId',posted,'leftToday',4-sent));
  -- S-07: the request keeps the kind, the operation, the category and two lengths, never the text or the details (detailsLength is
  -- null without details); the digest is the whole command's, as before.
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,gid,jsonb_build_object('kind','send-feedback','operationId',c->'operationId','category',
      c->'category','textLength',char_length(c->>'text'),'detailsLength',octet_length(attached::text)),sha256(convert_to(c::text,'UTF8')),
      result);
  return result;
end $$;
revoke all on function public.send_feedback(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.send_feedback(uuid,uuid,jsonb) to service_role;

notify pgrst, 'reload schema';
