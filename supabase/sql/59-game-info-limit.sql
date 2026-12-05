-- Patch 2.0.2, a Game Info document may hold 40,000 bytes (Avi, 2026-12-05: "Raise limit in 2.0.2"; docs/ROADMAP.md, 2.0.2).
-- Reapplicable source. Committed M01-M50 are immutable; deploy only the separately generated migration M51
-- (supabase/migrations/*_game_info_limit.sql), generated from this whole file. Precedent: 34-items.sql A2 (M40), which raised the
-- same number from 14,000 to 24,000.
--
-- What. The 2.0.2 Wiki copy keeps every live rule and adds the Season pass topic, so it measures 24,702 bytes of jsonb text against
-- today's 24,000, and 2.0.3 adds more. private.valid_game_info_document(tab, document), the check of the Wiki and Future Updates rows
-- (the drafts and the published copies, both tabs), is restated from its latest source (34-items.sql A2, M40) with one number
-- changed: octet_length(document::text) > 40000 (from 24000). Every other rule stays: 40 entries, titles of at most 80 characters,
-- bodies of at most 4,000, the entry keys, ids, patch numbers and guide links. Its body, ACL (revoked from public, anon,
-- authenticated and service_role, then EXECUTE for service_role) and owner are those of 34-items.sql. The existing rows are all far
-- below the new limit, so no row is rewritten.
-- Locks: replacing the function locks no table. The CHECKs on public.game_info_reads and private.game_info_drafts call the function
-- on each write only; Postgres does not re-check existing rows when a function body changes.
-- Edge: game-info's GAME_INFO_BODY_LIMIT becomes 49,152 bytes (a 40,000-byte document and its envelope); game-command keeps 16,384.
-- Release (M51): push M51 after M50, deploy game-info, and apply the 2.0.2 Wiki copy only once M51 is live.
--
-- The restatement sits in the SQL59 replay block, which tests/db/economy.test.ts reapplyEconomy() re-commits after older sources
-- (SQL34 restates this function; AGENTS.md, the M34 lesson). Every statement is reapplicable.
begin;

-- BEGIN SQL59 RESTATEMENTS
create or replace function private.valid_game_info_document(tab text, document jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare
  entry jsonb;
  entry_id text;
  seen_ids text[] := array[]::text[];
begin
  if tab is null or tab not in ('wiki', 'future') or jsonb_typeof(document) is distinct from 'object'
    or jsonb_typeof(document->'entries') is distinct from 'array' or octet_length(document::text) > 40000 then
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
-- END SQL59 RESTATEMENTS

notify pgrst, 'reload schema';
commit;
