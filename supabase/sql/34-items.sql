-- Patch 2.0 (M40): items. Reapplicable on M39 for local iteration (create table if not exists, add column if not exists, drop policy
-- or trigger if exists, create or replace); deploy only the separately generated migration M40, completed from this file (committed
-- M01-M39 are immutable). Local only: M40 is generated after M39, and the hosted push, the game-command, game-info and game-worker
-- deploys and the 2.0 client each wait for Avi's go (the release order goes in the M40 record, docs/operations/migrations.md). Plan
-- docs/superpowers/plans/2026-11-17-2.0-items.md ("Global Constraints") with Avi's decisions of 2026-11-17. Each task appends its
-- section here and its paragraph to this header. Every function is security invoker with an empty search path, and each restated
-- function is copied from its latest source and changed only as its section says (same signature, language, volatility, invoker mode,
-- revokes and grants). No game number, price, fee, limit, reward or rule changes beyond what a section names.
--
-- A2. Game Info document size (Task 1). private.valid_game_info_document(tab, document) is restated from 27-game-info-guides.sql (its
--    latest source; 28-33 do not restate it) with one change: a document may hold 24,000 bytes of document::text on both tabs, the
--    Wiki and Future Updates (from 14,000; the Wiki draft held 13,935 bytes of jsonb text when the plan was written). The 40-entry
--    limit, the 80-character titles, the 4,000-character bodies and every other rule stay. Its owner, language, immutability, invoker
--    mode and empty search path are kept, and its revokes and grants are restated from 26-game-info.sql (EXECUTE for service_role
--    only). The checks of private.game_info_drafts and public.game_info_reads call it, so a draft and its published copy may both hold
--    the larger document; every existing row is within the old limit and stays valid. The game-info Edge function reads a request
--    body of up to 32,768 bytes (GAME_INFO_BODY_LIMIT, backend/game-info.ts: a 24,000-byte document and its envelope); game-command
--    keeps 16,384 (readCommandBody's default, backend/http.ts).
--
-- Lock order: A2 replaces one function and takes no row lock.
begin;

-- A2. Game Info document size.

create or replace function private.valid_game_info_document(tab text, document jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare
  entry jsonb;
  entry_id text;
  seen_ids text[] := array[]::text[];
begin
  if tab is null or tab not in ('wiki', 'future') or jsonb_typeof(document) is distinct from 'object'
    or jsonb_typeof(document->'entries') is distinct from 'array' or octet_length(document::text) > 24000 then
    return false;
  end if;
  if jsonb_array_length(document->'entries') > 40 then return false; end if;
  if document - 'entries' <> '{}'::jsonb then return false; end if;

  for entry in select value from jsonb_array_elements(document->'entries') loop
    if jsonb_typeof(entry) is distinct from 'object'
      or jsonb_typeof(entry->'id') is distinct from 'string'
      or jsonb_typeof(entry->'title') is distinct from 'string'
      or jsonb_typeof(entry->'body') is distinct from 'string' then return false; end if;
    if entry - array['id', 'title', 'body', 'patch', 'video', 'videoLength'] <> '{}'::jsonb
      or char_length(entry->>'title') > 80 or (entry->>'title') !~ '[^[:space:]]'
      or char_length(entry->>'body') > 4000 or (entry->>'body') !~ '[^[:space:]]' then return false; end if;
    if entry ? 'patch' and (tab <> 'future' or jsonb_typeof(entry->'patch') <> 'string'
      or (entry->>'patch') !~ '^(0|[1-9][0-9]{0,2})[.](0|[1-9][0-9]{0,2})([.][1-9][0-9]{0,2})?$') then return false; end if;
    if entry ? 'video' and (tab <> 'wiki' or jsonb_typeof(entry->'video') <> 'string'
      or (entry->>'video') !~ '^https://((www[.])?youtube[.]com/watch[?]v=|youtu[.]be/)[A-Za-z0-9_-]{11}$') then return false; end if;
    if entry ? 'videoLength' and (not (entry ? 'video') or jsonb_typeof(entry->'videoLength') <> 'string'
      or (entry->>'videoLength') !~ '^([0-9]|[1-5][0-9]):[0-5][0-9]$') then return false; end if;
    entry_id := entry->>'id';
    if entry_id !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(entry_id) > 48 or entry_id = any(seen_ids) then
      return false;
    end if;
    seen_ids := array_append(seen_ids, entry_id);
  end loop;
  return true;
end $$;
revoke all on function private.valid_game_info_document(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.valid_game_info_document(text,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
