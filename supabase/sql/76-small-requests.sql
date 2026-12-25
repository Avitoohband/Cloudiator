-- Cloudiator 2.0.9, SQL76 (M66): follow-ups on answered feedback (Escalate), an invitations mark and the Marketplace history.
-- Reapplicable source. Committed M01-M65 are immutable; deploy only the separately generated migration M66.
--
-- Decisions. Plan docs/superpowers/plans/2026-12-25-2-0-9-part-1.md, Task 1; design approved by Avi on 25 Dec 2026: Escalate on any
-- answered report, up to three times, not counted toward the 5 feedback a game day ("Any report, not counted"); the last 90 days of
-- the seller's own sales and listings ("90 days"), a sold row showing the price and what the seller received ("Both"). The plan's
-- rulings: R1 (the answered-by check in the economy replay), R2 (invitationsSeenMs in the owner read), R3 (see_invitations never
-- moves back), R5 (market history details) and R12 (follow-up message titles).
--
-- What.
-- 1a. public.feedback: the status escalated (the player wrote back on an answered report; the team has not answered that yet).
--     feedback_answered_check holds for answered and escalated alike (an escalated report keeps its first answer).
-- 1b. public.feedback_follow_ups: at most three per report (n 1 to 3), each 10 to 1,000 characters once trimmed, with the team's
--     answer (1 to 2,000), its time, its team-reply message and who wrote it (all four or none). A player reads six columns of their
--     own (never the answer itself, which reaches them as the message, or the account); the backend inserts and answers them.
-- 1c. public.escalate_feedback, the command escalate-feedback, in send_feedback's shape (32-security-fixes.sql): the account lock,
--     the receipt replay by digest, exactly four keys, the text rule, then the report row locked. Another account's report or none is
--     not-found; a report not answered, or with its three follow-ups, is conflict; a refusal writes nothing. It inserts follow-up n+1
--     and marks the report escalated; it never counts public.feedback rows, so the daily limit is untouched. The receipt keeps the
--     text's length, never the text (S-07); the daily action cap charges it (private.receipted_command_kinds, the replay block).
-- 2.  public.notification_marks.invitations_seen_ms and public.see_invitations: how far the account has seen its invitations, moved
--     as see_notifications moves the notifications mark (never back, a future time cut to the database's now, no receipt). Until it
--     is first moved it reads as the notifications mark (R3: the stored mark starts from seen_ms; R2: owner_state reads it so), so
--     nothing old turns new at release. A marks row it creates stores seen_ms 0, which reads as a missing row does.
-- 3a. private.market_fee(price): the sale fee, 5 % floored and at least 1 gold, stated once (private.market_command states it too).
-- 3b. public.market_history: one row per closed listing (sold, cancelled or expired): the item as listed (its catalog id, version,
--     tier, rarity, quantity and any forge upgrade; null if the item was gone when the row was written), the price, what the seller
--     received (sold only), the listing and closing times. It has no buyer column: no buyer reaches a seller. The seller reads seven
--     columns of their own rows closed in the last 90 days on the database clock (R5, as public.market_offers reads its expiry);
--     only the close trigger writes it (the backend's INSERT); the listing purge's cascade removes it, needing no delete grant.
-- 3c. private.record_market_close, an invoker trigger function run by the market command (as the backend) and the sweep (as the
--     cron's role): the item from the listing's public offer (still there when the listing closes), else from the item row; the
--     closing time the listing's expiry for an expiry, else private.planning_now_ms() (the clock private.market_command lists with).
-- 3d. The trigger, after both functions it calls: after a listing's update from open to sold, cancelled or expired.
-- 3e. A backfill of every listing closed before M66: the closing time from its terminal receipt (the buy or the cancel), or its
--     expiry for an expiry; received from the seller's market-sale receipt (moneyCredit), else price - fee; the item from the item
--     row if it still exists, without its quantity or upgrade (which may have changed since).
-- 4.  Replay block (re-committed last by tests/db/economy.test.ts reapplyEconomy()): feedback_answered_by_check for answered and
--     escalated (R1: re-committing 30-feedback-mcp.sql adds it back as answered only); public.review_feedback (the follow-ups),
--     which re-committing SQL28 and SQL30-32 restates; public.owner_state with invitationsSeenMs, which the SQL34-74 blocks restate;
--     and, last, private.receipted_command_kinds with escalate-feedback, which the SQL64, SQL70, SQL72 and SQL74 closes restate.
--     review_feedback: New and its count include escalated reports; each item carries its follow-ups and latestAtMs (the latest of
--     its created and answered times and its follow-ups'), and every filter lists by latestAtMs, then the newest id; answering an
--     escalated report answers its open follow-up with one team reply titled "New answer to ..." (R12), the report answered again
--     (its first answer kept) with its suggestion cleared, and the same audit row. Mark read and suggest are unchanged: mark read
--     leaves an escalated report escalated, and Claude may suggest on it (only an answered report is conflict).
--
-- Release order: this database change first, then the Edge function game-info (it reads escalated reports) before game-command
-- (which creates them), then the client. Before the new game-command no report is escalated; before the new client nobody sees
-- invitationsSeenMs or the history. Not executed here: releases are not part of the plan.
-- Relies on: 28-feedback-buyback.sql and 30-feedback-mcp.sql (public.feedback and its checks), 32-security-fixes.sql
-- (review_feedback and send_feedback: the latest sources), 18-messages.sql (notification_marks and see_notifications), 74-pets-fox.sql
-- (owner_state and receipted_command_kinds: the latest sources), 12-market.sql (market_listings, market_offers,
-- market_close_listing), 36-payments.sql (private.market_command: the fee and the clock), 14-operations.sql (private.expire_listings)
-- and 24-dungeons.sql (private.cleanup_history: the 90-day listing purge, first stated in 15-release.sql).
-- Locks, each held until the commit: ACCESS EXCLUSIVE on public.feedback (its three CHECKs read every row once) and on
-- public.notification_marks (the new column; its CHECK reads every row once), both small; ACCESS EXCLUSIVE on private.market_listings
-- from `drop trigger if exists` (taken even when there is no trigger to drop, as measured on the local stack), so no listing is
-- listed, bought, cancelled or swept between the trigger and the backfill; and ACCESS EXCLUSIVE on public.owner_state (the view
-- restated), so every owner read waits. escalate_feedback takes the account's advisory lock, then the report row, and reads the clock
-- after both; see_invitations locks the account's marks row (its upsert). A close writes its history row in the closing transaction,
-- under the locks the market command or the sweep already holds.
begin;

-- 1a. Feedback: the status escalated, and the answered check for answered and escalated reports (28-feedback-buyback.sql).
alter table public.feedback drop constraint if exists feedback_status_check,
  add constraint feedback_status_check check (status in ('new','read','answered','escalated'));
alter table public.feedback drop constraint if exists feedback_answered_check,
  add constraint feedback_answered_check
    check ((status in ('answered','escalated'))=(answer is not null and answered_at_ms is not null and answer_message_id is not null));

-- 1b. The follow-ups.
create table if not exists public.feedback_follow_ups (
  id bigint generated always as identity primary key,
  feedback_id bigint not null references public.feedback(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  n smallint not null check (n between 1 and 3),
  text text not null check (char_length(text) between 10 and 1000),
  created_at_ms bigint not null check (created_at_ms>=0),
  answer text check (answer is null or char_length(answer) between 1 and 2000),
  answered_at_ms bigint check (answered_at_ms is null or answered_at_ms>=0),
  answer_message_id bigint unique references public.game_messages(id),
  answered_via text check (answered_via is null or answered_via in ('owner','claude-approved')),
  constraint feedback_follow_ups_answered_check check ((answer is null and answered_at_ms is null and answer_message_id is null
    and answered_via is null) or (answer is not null and answered_at_ms is not null and answer_message_id is not null
    and answered_via is not null)),
  unique (feedback_id,n)
);
create index if not exists feedback_follow_ups_owner_idx on public.feedback_follow_ups(owner_id);
alter table public.feedback_follow_ups enable row level security;
revoke all on public.feedback_follow_ups from public,anon,authenticated,service_role;
grant select (id,feedback_id,n,text,created_at_ms,answered_at_ms) on public.feedback_follow_ups to authenticated;
grant select,insert on public.feedback_follow_ups to service_role;
grant update (answer,answered_at_ms,answer_message_id,answered_via) on public.feedback_follow_ups to service_role;
revoke all on sequence public.feedback_follow_ups_id_seq from public,anon,authenticated,service_role;
drop policy if exists owner_read on public.feedback_follow_ups;
create policy owner_read on public.feedback_follow_ups for select to authenticated using (owner_id=(select auth.uid()));

-- 1c. The command escalate-feedback.
create or replace function public.escalate_feedback(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; f public.feedback%rowtype; gid uuid; now_ms bigint;
  used integer; trimmed text; receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=escalate_feedback.operation_id;
  if found then
    -- The digest decides: the request holds the text's length, not the text.
    if prior.request_digest<>sha256(convert_to(c::text,'UTF8')) then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  -- Each term is true or false, never null (a null term would let the OR chain fall through).
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['feedbackId','kind','operationId','text']
    or c->>'kind' is distinct from 'escalate-feedback' or c->>'operationId' is distinct from operation_id::text
    or not private.safe_integer(c->'feedbackId',1) or jsonb_typeof(c->'text') is distinct from 'string' then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  trimmed:=regexp_replace(c->>'text','^[[:space:]]+|[[:space:]]+$','','g');
  if char_length(trimmed) not between 10 and 1000 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into f from public.feedback b where b.id=(c->>'feedbackId')::bigint for update;
  if not found or f.owner_id<>actor_id then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select count(*) into used from public.feedback_follow_ups v where v.feedback_id=f.id;
  -- Only after the team's answer (an escalated report waits for it), and three at most.
  if f.status<>'answered' or used>=3 then return jsonb_build_object('ok',false,'code','conflict'); end if;
  select g.id into gid from public.gladiators g where g.owner_id=actor_id;
  now_ms:=private.planning_now_ms();
  insert into public.feedback_follow_ups(feedback_id,owner_id,n,text,created_at_ms) values(f.id,actor_id,used+1,trimmed,now_ms);
  update public.feedback b set status='escalated' where b.id=f.id;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('feedbackId',f.id,'followUp',used+1,'left',2-used));
  -- S-07: the request keeps the kind, the operation, the report and the text's length, never the text; the digest is the command's.
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,gid,jsonb_build_object('kind','escalate-feedback','operationId',c->'operationId',
      'feedbackId',c->'feedbackId','textLength',char_length(c->>'text')),sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.escalate_feedback(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.escalate_feedback(uuid,uuid,jsonb) to service_role;

-- 2. The invitations mark (18-messages.sql's notifications mark, R3).
alter table public.notification_marks add column if not exists invitations_seen_ms bigint;
alter table public.notification_marks drop constraint if exists notification_marks_invitations_seen_ms_check,
  add constraint notification_marks_invitations_seen_ms_check check (invitations_seen_ms is null or invitations_seen_ms>=0);
create or replace function public.see_invitations(actor_id uuid, up_to_ms bigint) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint; stored bigint;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if up_to_ms is null or up_to_ms<0 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  -- Never back: an unmoved mark starts from the notifications mark. A new row's seen_ms 0 reads as no notifications mark.
  insert into public.notification_marks as m(owner_id,seen_ms,invitations_seen_ms) values(actor_id,0,least(up_to_ms,now_ms))
    on conflict (owner_id) do update set invitations_seen_ms=greatest(coalesce(m.invitations_seen_ms,m.seen_ms),excluded.invitations_seen_ms)
    returning m.invitations_seen_ms into stored;
  return jsonb_build_object('ok',true,'value',jsonb_build_object('seenMs',stored));
end $$;
revoke all on function public.see_invitations(uuid,bigint) from public,anon,authenticated;
grant execute on function public.see_invitations(uuid,bigint) to service_role;

-- 3a. The sale fee, once.
create or replace function private.market_fee(price bigint) returns bigint
language sql immutable security invoker set search_path='' as $$
  select greatest(1,price*5/100)
$$;
revoke all on function private.market_fee(bigint) from public,anon,authenticated,service_role;
grant execute on function private.market_fee(bigint) to service_role;

-- 3b. The Marketplace history.
create table if not exists public.market_history (
  listing_id uuid primary key references private.market_listings(id) on delete cascade,
  owner_id uuid not null,
  seller_gladiator_id uuid not null,
  item jsonb check (item is null or jsonb_typeof(item)='object'),
  price bigint not null check (price between 1 and 1000000000),
  received bigint check (received is null or received>=0),
  status text not null check (status in ('sold','cancelled','expired')),
  listed_at_ms bigint not null check (listed_at_ms>=0),
  closed_at_ms bigint not null check (closed_at_ms>=0),
  constraint market_history_sold_check check ((status='sold')=(received is not null))
);
create index if not exists market_history_owner_closed_idx on public.market_history(owner_id,closed_at_ms desc);
alter table public.market_history enable row level security;
revoke all on public.market_history from public,anon,authenticated,service_role;
grant select (listing_id,item,price,received,status,listed_at_ms,closed_at_ms) on public.market_history to authenticated;
grant insert on public.market_history to service_role;
drop policy if exists owner_read on public.market_history;
create policy owner_read on public.market_history for select to authenticated
  using (owner_id=(select auth.uid()) and closed_at_ms>floor(extract(epoch from clock_timestamp())*1000)::bigint-7776000000);

-- 3c. The close records the listing (R5).
create or replace function private.record_market_close() returns trigger
language plpgsql security invoker set search_path='' as $$
declare listed jsonb; seller_owner uuid;
begin
  select o.item into listed from public.market_offers o where o.id=new.id;
  if listed is null then select i.item into listed from public.item_instances i where i.id=new.item_id; end if;
  select g.owner_id into seller_owner from public.gladiators g where g.id=new.seller_gladiator_id;
  insert into public.market_history(listing_id,owner_id,seller_gladiator_id,item,price,received,status,listed_at_ms,closed_at_ms)
    values(new.id,seller_owner,new.seller_gladiator_id,
      case when listed is not null then jsonb_build_object('catalogId',listed->'catalogId','catalogVersion',listed->'catalogVersion',
        'tier',listed->'tier','rarity',listed->'rarity','quantity',listed->'quantity')
        ||case when listed ? 'upgrade' then jsonb_build_object('upgrade',listed->'upgrade') else '{}'::jsonb end end,
      new.price,case when new.status='sold' then new.price-private.market_fee(new.price) end,new.status,new.listed_at_ms,
      case when new.status='expired' then new.expires_at_ms else private.planning_now_ms() end);
  return null;
end $$;
revoke all on function private.record_market_close() from public,anon,authenticated,service_role;

-- 3d. The trigger, after both functions it calls.
drop trigger if exists record_market_close on private.market_listings;
create trigger record_market_close after update on private.market_listings for each row
  when (old.status='open' and new.status<>'open') execute function private.record_market_close();

-- 3e. The listings closed before M66, written once (each later close writes its own row through the trigger).
-- Sold and cancelled close at their terminal receipt's time, an expiry at the listing's expiry; a sale received its market-sale
-- receipt's moneyCredit (price - fee when that result no longer holds it); the item as its row holds it now, if it still exists.
insert into public.market_history(listing_id,owner_id,seller_gladiator_id,item,price,received,status,listed_at_ms,closed_at_ms)
select l.id,g.owner_id,l.seller_gladiator_id,
  case when i.id is not null then jsonb_build_object('catalogId',i.item->'catalogId','catalogVersion',i.item->'catalogVersion',
    'tier',i.item->'tier','rarity',i.item->'rarity') end,
  l.price,case when l.status='sold' then coalesce((s.result#>>'{value,moneyCredit}')::bigint,l.price-private.market_fee(l.price)) end,
  l.status,l.listed_at_ms,
  case when l.status='expired' then l.expires_at_ms else floor(extract(epoch from t.created_at)*1000)::bigint end
from private.market_listings l
join public.gladiators g on g.id=l.seller_gladiator_id
left join public.item_instances i on i.id=l.item_id
left join public.operation_receipts t on t.receipt_id=l.terminal_receipt_id
left join lateral (select r.result from public.operation_receipts r where r.gladiator_id=l.seller_gladiator_id
  and r.request->>'kind'='market-sale' and r.request->>'listingId'=l.id::text limit 1) s on l.status='sold'
where l.status<>'open' and not exists(select 1 from public.market_history h where h.listing_id=l.id)
on conflict (listing_id) do nothing;

-- BEGIN SQL76 RESTATEMENTS
-- 4. R1: 30-feedback-mcp.sql's answered-by check for answered and escalated reports (re-committing SQL30 adds it back as answered
-- only, so it is restated here, after that replay).
alter table public.feedback drop constraint if exists feedback_answered_by_check;
alter table public.feedback add constraint feedback_answered_by_check check ((status in ('answered','escalated'))=(answered_via is not null));

-- public.review_feedback, restated from its latest source, 32-security-fixes.sql, for the follow-ups (section 4 of the header). The
-- caller and shape checks, mark read, suggest and the M37 approval check are unchanged.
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
    -- 2.0.9: New holds escalated reports too. Each item carries its follow-ups and its latest time (greatest skips nulls: created,
    -- answered, and each follow-up's created and answered), and the list runs latest first, then newest id.
    select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'category',x.category,'text',x.text,'details',x.details,'status',x.status,
        'createdAtMs',x.created_at_ms,'gladiatorName',x.name,'answer',x.answer,'answeredAtMs',x.answered_at_ms,'answeredVia',x.answered_via,
        'suggestion',x.suggested_answer,'suggestedAtMs',x.suggested_at_ms,'followUps',x.follow_ups,'latestAtMs',x.latest_at_ms)
        order by x.latest_at_ms desc,x.id desc),'[]'::jsonb)
      into items
      from (select b.id,b.category,b.text,b.details,b.status,b.created_at_ms,g.name,b.answer,b.answered_at_ms,b.answered_via,b.suggested_answer,
          b.suggested_at_ms,coalesce(u.follow_ups,'[]'::jsonb) as follow_ups,greatest(b.created_at_ms,b.answered_at_ms,u.follow_up_latest) as latest_at_ms
        from public.feedback b
        left join public.gladiators g on g.id=b.gladiator_id
        left join lateral (select jsonb_agg(jsonb_build_object('n',v.n,'text',v.text,'createdAtMs',v.created_at_ms,'answer',v.answer,
            'answeredAtMs',v.answered_at_ms,'answeredVia',v.answered_via) order by v.n) as follow_ups,
            max(greatest(v.created_at_ms,v.answered_at_ms)) as follow_up_latest
          from public.feedback_follow_ups v where v.feedback_id=b.id) u on true
        where wanted='all' or b.status=wanted or (wanted='new' and b.status='escalated')
        order by latest_at_ms desc,b.id desc limit 100) x;
    return jsonb_build_object('ok',true,'items',items,'newCount',(select count(*) from public.feedback b where b.status in ('new','escalated')));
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
  -- R12: the answer to a follow-up is "New " and the heading with its first letter lowered.
  if f.status='escalated' then heading:='New '||lower(left(heading,1))||substr(heading,2); end if;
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
  if f.status='escalated' then
    -- 2.0.9: the open follow-up gets the answer; the report is answered again, keeping its first answer, with no suggestion.
    update public.feedback_follow_ups v set answer=reply,answered_at_ms=now_ms,answer_message_id=posted,
      answered_via=case when approved then 'claude-approved' else 'owner' end where v.feedback_id=f.id and v.answer is null;
    if not found then raise exception 'escalated feedback without an open follow-up'; end if;
    update public.feedback b set status='answered',suggested_answer=null,suggested_at_ms=null where b.id=f.id;
  else
    update public.feedback b set status='answered',answer=reply,answered_at_ms=now_ms,answer_message_id=posted,
      answered_via=case when approved then 'claude-approved' else 'owner' end,suggested_answer=null,suggested_at_ms=null where b.id=f.id;
  end if;
  -- S-06: the accepted answer, in the same transaction: the editor, the item and the stored (trimmed) answer's digest.
  insert into private.game_info_audit(at_ms,actor,mcp,action,tab,feedback_id,digest)
    values(floor(extract(epoch from clock_timestamp())*1000)::bigint,actor_id,false,'answer','feedback',f.id,sha256(convert_to(reply,'UTF8')));
  return jsonb_build_object('ok',true,'id',f.id,'status','answered','messageId',posted);
end $$;
revoke all on function public.review_feedback(uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.review_feedback(uuid,boolean,jsonb) to service_role;

-- Latest source: 74-pets-fox.sql (public.owner_state). 2.0.9: the inbox adds invitationsSeenMs (R2), the later of the invitations
-- mark (the notifications mark until it is first moved) and the gladiator's creation; nothing else changes. Its grants are kept.
create or replace view public.owner_state with (security_invoker=true) as
select g.owner_id,jsonb_build_object(
  'gladiatorId',g.id,'name',g.name,'appearance',g.appearance,'currentBuild',b.current_build,'pendingBuild',b.pending_build,'buildVersion',b.version,
  'schedule',s.schedule,'scheduleVersion',s.version,'rotationVersion',s.rotation_version,'wallets',jsonb_build_object('money',w.money,'renown',w.renown),
  'reservedFees',jsonb_build_object('money',coalesce((select sum(r.money) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0),
    'renown',coalesce((select sum(r.renown) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0)),
  'inventory',coalesce((select jsonb_agg(i.item order by i.id) from public.item_instances i where i.gladiator_id=g.id),'[]'::jsonb),'inventoryCapacity',60+10*entitled.bag_slots,
  'looks',jsonb_build_object('banner',g.look_banner,'pet',g.look_pet,'owned',entitled.owned,'bagSlotsBought',entitled.bag_slots,
    'skin',case when entitled.owned ? ('skin:'||g.look_skin) then g.look_skin end,'refundedSkin',g.look_skin_refund,
    'weaponSkin',case when entitled.owned ? ('weapon-skin:'||g.look_weapon_skin) then g.look_weapon_skin end,
    'showWeapon',g.look_show_weapon,'showShield',g.look_show_shield,
    'dyes',jsonb_build_object('unused',dyed.unused,'running',dyed.running),
    'petStays',g.look_pet_stays,
    'pets',coalesce((select jsonb_object_agg(w.pet,jsonb_build_object('name',w.name,'lines',w.lines,
      'coat',case when entitled.owned ? ('coat:'||w.pet||':'||w.coat) then w.coat end)) from public.pet_words w
      where w.gladiator_id=g.id),'{}'::jsonb))
    ||case when dyed.running ? g.look_armor_dye then jsonb_build_object('armorDye',
      jsonb_build_object('color',g.look_armor_dye,'endsAtMs',dyed.running->g.look_armor_dye)) else '{}'::jsonb end
    ||case when dyed.running ? g.look_weapon_dye then jsonb_build_object('weaponDye',
      jsonb_build_object('color',g.look_weapon_dye,'endsAtMs',dyed.running->g.look_weapon_dye)) else '{}'::jsonb end,
  'buyBack',coalesce((select jsonb_agg(jsonb_build_object('saleId',x.id,'item',x.item,'price',x.price,'soldAtMs',x.sold_at_ms,
      'expiresAtMs',x.sold_at_ms-x.sold_at_ms%14400000+14400000) order by x.id desc)
    from (select n.id,n.item,n.price,n.sold_at_ms,n.bought_back_at_ms from public.npc_sales n where n.gladiator_id=g.id
      and n.sold_at_ms/14400000=floor(extract(epoch from statement_timestamp())*1000)::bigint/14400000 order by n.id desc limit 10) x
    where x.bought_back_at_ms is null),'[]'::jsonb),
  'dailyReward',(select jsonb_build_object('day',case when d.claim_day>=utc.today then d.streak_day when d.claim_day=utc.today-1 then d.streak_day%7+1 else 1 end,
      'missed',coalesce(d.claim_day<utc.today-1,false),'nextDayAtMs',(utc.today+1)*86400000,
      'claimed',case when d.claim_day>=utc.today then (select r.result->'value' from public.operation_receipts r where r.receipt_id=d.receipt_id) end)
    from (select floor(extract(epoch from statement_timestamp())*1000)::bigint/86400000 as today) utc),
  'ownedCosmetics',coalesce((select jsonb_agg(jsonb_build_object('catalogId',c.catalog_id,'catalogVersion',c.catalog_version,'binding',c.binding) order by c.catalog_id) from public.owned_cosmetics c where c.gladiator_id=g.id),'[]'::jsonb),
  'progression',jsonb_build_object('level',g.level,'xp',g.xp,'earnedAttributePoints',g.earned_points,'unspentAttributePoints',g.unspent_points,'league',g.league,'peakStrength',g.peak_strength,'rating',g.rating),
  'stamina',jsonb_build_object('current',g.stamina_current,'maximum',g.stamina_maximum),'tournamentOptIn',g.tournament_opt_in,'processedSlotIndex',g.processed_slot_index,
  'staminaPotions',(select jsonb_build_object('drunkToday',case when p.game_day>=gd.today then p.drunk else 0 end,'nextGameDayAtMs',(gd.today+1)*14400000)
    from (select floor(extract(epoch from statement_timestamp())*1000)::bigint/14400000 as today) gd),
  -- B3 (Task 9b): the health potions the gladiator's activities set aside for their fights (0 when none).
  'healthPotionsSetAside',coalesce((select sum(sa.units) from public.potion_set_asides sa where sa.gladiator_id=g.id),0),
  -- SQL35 section 6: the free attribute reset (null without a grant), and when the reset build took effect (its slot's start).
  'attributeReset',case when ar.gladiator_id is null then null when ar.used_at_ms is not null then 'used'
    when b.pending_build->'freeReset'='true'::jsonb then 'pending' else 'available' end,
  'attributeResetUsedAtMs',ar.used_slot*4800000,
  'currentActivity',case when rest.gladiator_id is null then coalesce((select jsonb_build_object('id',a.id,'kind',coalesce(a.resolved_kind,a.requested->>'kind'),
      'status',case when a.status='completed' then 'completed' when a.status='preparing' then 'queued'
        when extract(epoch from statement_timestamp())*1000<a.ends_at_ms then 'active' else 'processing' end,
      'startsAtMs',a.starts_at_ms,'endsAtMs',a.ends_at_ms,
      'label',case coalesce(a.resolved_kind,a.requested->>'kind') when 'training' then 'Training'
        when 'rest' then case when a.fallback and a.rest_reason is null then 'Resting (not enough stamina)' else 'Resting' end
        when 'expedition' then 'Expedition' when 'dungeon' then 'Dungeon' when 'deep' then 'The Deep'
        when 'raid' then case when a.requested->>'content'='cinder-aerie' then 'The Cinder Aerie' else 'Raid' end
        when 'arena' then 'Arena' else 'Tournament' end)
      ||case when a.resolved_kind in ('deep','dungeon') and a.requested->>'difficulty'='hard' then '{"difficulty":"hard"}'::jsonb else '{}'::jsonb end
      ||case when a.rest_reason is not null then jsonb_build_object('restReason',a.rest_reason)
      when a.requested->>'kind'='deep' and a.resolved_kind='rest' and a.fallback
        then '{"deepRested":true}'::jsonb else '{}'::jsonb end
    from public.activities a where a.gladiator_id=g.id order by a.slot_index desc limit 1),
    jsonb_build_object('id',g.id,'kind','orientation','status',case when extract(epoch from statement_timestamp())*1000<g.orientation_end_ms then 'active' else 'processing' end,
      'startsAtMs',g.created_at_ms,'endsAtMs',g.orientation_end_ms,'label','Orientation')) end,
  'restingUntilSlot',case when rest.signalled_at_ms is not null then rest.through_slot+1 end,
  'wornTitle',g.worn_title,
  'titles',coalesce((select jsonb_agg(jsonb_build_object('id',t.title_id,'earnedAtMs',t.earned_at_ms,'activityId',t.activity_id,
      'source',t.source,'detail',t.detail) order by t.earned_at_ms,t.title_id)
    from public.gladiator_titles t where t.gladiator_id=g.id and (t.source<>'season-pass' or entitled.owned ? t.title_id)),'[]'::jsonb),
  'titleProgress',coalesce((select jsonb_object_agg(c.counter,c.value) from public.title_counters c where c.gladiator_id=g.id),'{}'::jsonb)
    ||jsonb_build_object('gold-earned',
      coalesce((select c.value from public.title_counters c where c.gladiator_id=g.id and c.counter='gold-v2'),0)
      +coalesce((select c.value from public.title_counters c where c.gladiator_id=g.id and c.counter='gold-v1'),0)/4,
      'days-in-camp',(floor(extract(epoch from statement_timestamp())*1000)::bigint-g.created_at_ms)/86400000),
  'inbox',jsonb_build_object(
    'unread',(select count(*) from public.game_messages m where not m.hidden and m.published_at_ms>g.created_at_ms
      and (m.recipient_id is null or m.recipient_id=g.owner_id)
      and not exists(select 1 from public.message_reads r where r.owner_id=g.owner_id and r.message_id=m.id)),
    'readIds',coalesce((select jsonb_agg(r.message_id order by r.message_id) from public.message_reads r
      join public.game_messages m on m.id=r.message_id and not m.hidden where r.owner_id=g.owner_id),'[]'::jsonb),
    'sinceMs',g.created_at_ms,
    'newNotifications',(select count(*) from public.activities a where a.gladiator_id=g.id and a.status='completed'
      and a.resolved_kind in ('training','expedition','arena','tournament','dungeon','deep','raid') and a.summary is not null and a.settled_at_ms is not null
      and a.settled_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
      and a.settled_at_ms>greatest(coalesce(nm.seen_ms,0),g.created_at_ms))
      +(select count(*) from (select distinct t.source,t.earned_at_ms from public.gladiator_titles t where t.gladiator_id=g.id
        and t.activity_id is null and t.source<>'joined' and t.earned_at_ms>greatest(coalesce(nm.seen_ms,0),g.created_at_ms)) n),
    'notificationsSeenMs',greatest(coalesce(nm.seen_ms,0),g.created_at_ms),
    'invitationsSeenMs',greatest(coalesce(nm.invitations_seen_ms,nm.seen_ms,0),g.created_at_ms))) || coalesce((select jsonb_build_object('progressionCapAdjustment',p.adjustment)
      from public.pve30_adjustments p where p.gladiator_id=g.id),'{}'::jsonb) || case when exists(select 1 from public.world_revision_state r where r.singleton and r.rules_version='v4')
    then '{"rulesVersion":"v4"}'::jsonb else '{}'::jsonb end
  ||case when exists(select 1 from public.world_revision_state release where release.singleton and release.rules_version in ('v3','v4')
    and release.dungeon_targeting_from_slot<=g.processed_slot_index+1) then '{"dungeonTargetingAvailable":true}'::jsonb
    else '{}'::jsonb end
  ||jsonb_build_object('autoStaminaPotions',g.auto_stamina_potions) as state
from public.gladiators g join public.builds b on b.gladiator_id=g.id join public.schedules s on s.gladiator_id=g.id join public.wallets w on w.gladiator_id=g.id
  left join public.character_rests rest on rest.gladiator_id=g.id and rest.since_slot<=g.processed_slot_index and g.processed_slot_index<=rest.through_slot
  left join public.notification_marks nm on nm.owner_id=g.owner_id
  left join public.daily_rewards d on d.gladiator_id=g.id
  left join public.stamina_potion_days p on p.gladiator_id=g.id
  left join public.attribute_resets ar on ar.gladiator_id=g.id
  cross join lateral (
    select (count(*) filter (where e.sku='bag-slots'))::integer as bag_slots,
      coalesce(jsonb_agg(e.sku order by e.sku collate "C") filter (where (e.sku in
        ('supporter-banner','camp-dog','oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer','winter-supporter',
          'winged-cat','tabby-cat','owl')
        or starts_with(e.sku,'skin:') or starts_with(e.sku,'weapon-skin:') or starts_with(e.sku,'coat:'))
        and (e.requires_access_sku is null or exists(select 1 from public.entitlements active_access
          where active_access.owner_id=e.owner_id and active_access.sku=e.requires_access_sku and active_access.status='active'))),'[]'::jsonb) as owned
    from public.entitlements e where e.owner_id=g.owner_id and e.status='active'
  ) entitled
  cross join lateral (
    select coalesce((select jsonb_object_agg(u.color,u.units) from (select x.color,count(*)::integer as units from public.dye_stock x
        where x.owner_id=g.owner_id and x.status='unused' group by x.color) u),'{}'::jsonb) as unused,
      coalesce((select jsonb_object_agg(r.color,r.ends_at_ms) from public.dye_colors r where r.owner_id=g.owner_id
        and r.ends_at_ms>floor(extract(epoch from clock_timestamp())*1000)::bigint),'{}'::jsonb) as running
  ) dyed;

-- The daily action cap counts escalate-feedback (SQL34 A1: tests/db/action-cap.test.ts keeps this list equal to the Edge function's
-- RECEIPTED_KINDS). Restated from its latest source, 74-pets-fox.sql, with escalate-feedback in its sorted place (see-invitations
-- writes no receipt, so it is not listed); nothing else changes. Its ACL is restated as 34-items.sql and 36-payments.sql grant it.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['accept-quest','answer-dungeon-party-invite','block-player','build-home','buy-back','buy-bag-slots','buy-dye','buy-listing','buy-shop',
    'cancel-build','cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing','cancel-raid','cancel-spar-invite',
    'change-appearance','claim-daily-reward','claim-gift','claim-season-day','claim-season-reward','claim-welcome-gift',
    'create-character','create-dungeon-party','create-listing','decline-home-invite',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-home-trophy','edit-schedule','escalate-feedback','find-fox','finish-quest','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','plan-solo-raid','queue-build','redeem-coupon','remove-friend','report-pet',
    'respond-to-friend-request',
    'respond-to-spar-invite','revoke-home-invite','salvage-item','save-pve-role','save-rotation','sell-item','send-feedback','send-friend-request','send-home-invite',
    'send-spar-invite','set-auto-stamina-potions','set-day-override','set-home-invitations','set-looks','set-pet','set-rotation-enabled','set-tournament-opt-in','unblock-player','upgrade-home','use-dye','wear-title']::text[]
$$;
revoke all on function private.receipted_command_kinds() from public,anon,authenticated;
grant execute on function private.receipted_command_kinds() to service_role;
-- END SQL76 RESTATEMENTS

notify pgrst, 'reload schema';
commit;
