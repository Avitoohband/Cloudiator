-- Cloudiator 2.0.8, SQL75 (M65): no stacked marks in pet lines, one SQL helper each for the pet name and the shop pets, and the
-- Camp Advisor title. Reapplicable source. Committed M01-M64 are immutable; deploy only the separately generated migration M65.
--
-- Decisions. Plan docs/superpowers/plans/2026-12-24-2-0-8-her-armor.md, Task 8, from the 2.0.7 final review
-- (logs/pets-20261222/sdd-workspace/final-review.md, item 8 and the 2.0.8 internal work: a stacked-marks rule in SQL and the domain
-- together, the pet name rule and the shop pets each in one SQL function); its ruling R7: pet names are ASCII only, so the
-- stacked-marks rule applies to lines. The Camp Advisor is Avi's (24 Dec 2026, idea 243): "The title is unique".
--
-- What.
-- 1. private.valid_pet_name(name): the pet name rule of 74-pets-fox.sql (3 to 20 of A-Z, a-z, 0-9, space, _ and -, already trimmed),
--    stated once. Equal to petNameOf in supabase/functions/_shared/domain/pets.ts on a trimmed name.
-- 2. private.is_pet_shop_sku(sku): the pets the shop sells (the two cats and the owl), stated once. Equal to isShopPetSku there.
-- 3. private.stacked_marks(line): four or more marks (Unicode general category M: Mn, Mc and Me) in a row, anywhere in the line.
--    PostgreSQL's regular expressions have no \p{M}, so its class lists every M range as Node 22.19 (Unicode 16.0) knows them;
--    tests/domain/pets.test.ts keeps the list equal to \p{M} (STACKED_MARKS in the domain). One to three marks on a letter stay
--    allowed (Hebrew niqqud, Thai, Devanagari).
-- 4. The guard: M65 stops with 'pet lines with stacked marks exist' if a saved line already has four marks in a row, instead of
--    leaving a row that breaks the line rule of 5 (replacing the function a CHECK calls re-checks no row).
-- 5. private.valid_pet_lines(lines), restated from 74-pets-fox.sql: a line with stacked marks is refused too (petLineOf in the
--    domain). It still allows at most three lines (PET_LINES_MAX there).
-- 6. Restated to call the helpers, with no other change: pet_words_name_check and public.set_pet (the name);
--    entitlement_products_check, paid_catalog_product_check, the clear_revoked_pet trigger and public.supporter_shop_v3 (the shop
--    pets). Each CHECK and the trigger come after the function they call.
-- 7. Replay block (re-committed last by tests/db/economy.test.ts reapplyEconomy()): public.supporter_shop_v2 (the shop pets, as 6),
--    which SQL74's block restates; private.title_rules() with the Camp Advisor (measure award) after Quality Evaluation Lead, which
--    the SQL22-24 replays and the SQL45-58 blocks restate; and private.give_title, which re-committing 23-awards.sql restates: the
--    Camp Advisor has one holder, so giving it to another gladiator is refused (23505, writing nothing) and its holder keeps it;
--    given again to its holder, it answers as before (given false).
-- public.set_looks needs no restatement: its pet check reads private.pet_coats and private.owns_payment_look, neither rule.
-- public.owner_state keeps its literal lists: a signed-in reader cannot call a private function.
--
-- Release order: this database change first, then the Edge function game-command (it bundles the domain's PET_LINES_MAX and the
-- stacked-marks rule in petLineOf), then the client. Before the new game-command, a line with stacked marks reaches SQL and is
-- answered invalid, as any line outside the rule. No new table, column, policy or trigger; the only new grants are the three
-- helpers' EXECUTE for service_role (every caller runs as the backend or the owner). Giving the Camp Advisor in production is a
-- release step that needs Avi's go; no gladiator is named here.
-- Relies on: 74-pets-fox.sql (valid_pet_lines, set_pet, pet_words, the two price-list CHECKs, the clear_revoked_pet trigger,
-- supporter_shop_v2 and v3: the latest sources), 58-winter-pass-daily-reward.sql (title_rules: the latest source) and 23-awards.sql
-- (give_title: the latest source).
-- Locks: the restated pet_words_name_check reads every pet_words row once, and the two price-list CHECKs every price-list row once
-- (ACCESS EXCLUSIVE on each table while it runs; all small); the guard reads every pet_words row; the trigger is dropped and created
-- again (ACCESS EXCLUSIVE on public.entitlements briefly). Giving the Camp Advisor takes the account lock, the gladiator row, then the
-- title's own advisory lock, and reads the clock after all three.
begin;

-- 1. The pet name rule, once (74-pets-fox.sql stated it in pet_words_name_check and public.set_pet).
create or replace function private.valid_pet_name(name text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select name collate "C" ~ '^[A-Za-z0-9_-][A-Za-z0-9 _-]{1,18}[A-Za-z0-9_-]$'
$$;
revoke all on function private.valid_pet_name(text) from public,anon,authenticated,service_role;
grant execute on function private.valid_pet_name(text) to service_role;

-- 2. The pets the shop sells, once (74-pets-fox.sql named them in the price-list CHECKs, the refund trigger and the shop reads).
create or replace function private.is_pet_shop_sku(sku text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select sku in ('winged-cat','tabby-cat','owl')
$$;
revoke all on function private.is_pet_shop_sku(text) from public,anon,authenticated,service_role;
grant execute on function private.is_pet_shop_sku(text) to service_role;

-- 3. Four or more marks in a row: every \p{M} range, as \uXXXX up to U+FFFF and \UXXXXXXXX above (collate "C": code point order).
create or replace function private.stacked_marks(line text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select line collate "C" ~ ('['
    || '\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u05bf\u05c1-\u05c2\u05c4-\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc'
    || '\u06df-\u06e4\u06e7-\u06e8\u06ea-\u06ed\u0711\u0730-\u074a\u07a6-\u07b0\u07eb-\u07f3\u07fd\u0816-\u0819\u081b-\u0823'
    || '\u0825-\u0827\u0829-\u082d\u0859-\u085b\u0897-\u089f\u08ca-\u08e1\u08e3-\u0903\u093a-\u093c\u093e-\u094f\u0951-\u0957'
    || '\u0962-\u0963\u0981-\u0983\u09bc\u09be-\u09c4\u09c7-\u09c8\u09cb-\u09cd\u09d7\u09e2-\u09e3\u09fe\u0a01-\u0a03\u0a3c'
    || '\u0a3e-\u0a42\u0a47-\u0a48\u0a4b-\u0a4d\u0a51\u0a70-\u0a71\u0a75\u0a81-\u0a83\u0abc\u0abe-\u0ac5\u0ac7-\u0ac9\u0acb-\u0acd'
    || '\u0ae2-\u0ae3\u0afa-\u0aff\u0b01-\u0b03\u0b3c\u0b3e-\u0b44\u0b47-\u0b48\u0b4b-\u0b4d\u0b55-\u0b57\u0b62-\u0b63\u0b82'
    || '\u0bbe-\u0bc2\u0bc6-\u0bc8\u0bca-\u0bcd\u0bd7\u0c00-\u0c04\u0c3c\u0c3e-\u0c44\u0c46-\u0c48\u0c4a-\u0c4d\u0c55-\u0c56'
    || '\u0c62-\u0c63\u0c81-\u0c83\u0cbc\u0cbe-\u0cc4\u0cc6-\u0cc8\u0cca-\u0ccd\u0cd5-\u0cd6\u0ce2-\u0ce3\u0cf3\u0d00-\u0d03'
    || '\u0d3b-\u0d3c\u0d3e-\u0d44\u0d46-\u0d48\u0d4a-\u0d4d\u0d57\u0d62-\u0d63\u0d81-\u0d83\u0dca\u0dcf-\u0dd4\u0dd6\u0dd8-\u0ddf'
    || '\u0df2-\u0df3\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u0eb1\u0eb4-\u0ebc\u0ec8-\u0ece\u0f18-\u0f19\u0f35\u0f37\u0f39\u0f3e-\u0f3f'
    || '\u0f71-\u0f84\u0f86-\u0f87\u0f8d-\u0f97\u0f99-\u0fbc\u0fc6\u102b-\u103e\u1056-\u1059\u105e-\u1060\u1062-\u1064\u1067-\u106d'
    || '\u1071-\u1074\u1082-\u108d\u108f\u109a-\u109d\u135d-\u135f\u1712-\u1715\u1732-\u1734\u1752-\u1753\u1772-\u1773\u17b4-\u17d3'
    || '\u17dd\u180b-\u180d\u180f\u1885-\u1886\u18a9\u1920-\u192b\u1930-\u193b\u1a17-\u1a1b\u1a55-\u1a5e\u1a60-\u1a7c\u1a7f'
    || '\u1ab0-\u1ace\u1b00-\u1b04\u1b34-\u1b44\u1b6b-\u1b73\u1b80-\u1b82\u1ba1-\u1bad\u1be6-\u1bf3\u1c24-\u1c37\u1cd0-\u1cd2'
    || '\u1cd4-\u1ce8\u1ced\u1cf4\u1cf7-\u1cf9\u1dc0-\u1dff\u20d0-\u20f0\u2cef-\u2cf1\u2d7f\u2de0-\u2dff\u302a-\u302f\u3099-\u309a'
    || '\ua66f-\ua672\ua674-\ua67d\ua69e-\ua69f\ua6f0-\ua6f1\ua802\ua806\ua80b\ua823-\ua827\ua82c\ua880-\ua881\ua8b4-\ua8c5'
    || '\ua8e0-\ua8f1\ua8ff\ua926-\ua92d\ua947-\ua953\ua980-\ua983\ua9b3-\ua9c0\ua9e5\uaa29-\uaa36\uaa43\uaa4c-\uaa4d\uaa7b-\uaa7d'
    || '\uaab0\uaab2-\uaab4\uaab7-\uaab8\uaabe-\uaabf\uaac1\uaaeb-\uaaef\uaaf5-\uaaf6\uabe3-\uabea\uabec-\uabed\ufb1e\ufe00-\ufe0f'
    || '\ufe20-\ufe2f\U000101fd\U000102e0\U00010376-\U0001037a\U00010a01-\U00010a03\U00010a05-\U00010a06\U00010a0c-\U00010a0f'
    || '\U00010a38-\U00010a3a\U00010a3f\U00010ae5-\U00010ae6\U00010d24-\U00010d27\U00010d69-\U00010d6d\U00010eab-\U00010eac'
    || '\U00010efc-\U00010eff\U00010f46-\U00010f50\U00010f82-\U00010f85\U00011000-\U00011002\U00011038-\U00011046\U00011070'
    || '\U00011073-\U00011074\U0001107f-\U00011082\U000110b0-\U000110ba\U000110c2\U00011100-\U00011102\U00011127-\U00011134'
    || '\U00011145-\U00011146\U00011173\U00011180-\U00011182\U000111b3-\U000111c0\U000111c9-\U000111cc\U000111ce-\U000111cf'
    || '\U0001122c-\U00011237\U0001123e\U00011241\U000112df-\U000112ea\U00011300-\U00011303\U0001133b-\U0001133c\U0001133e-\U00011344'
    || '\U00011347-\U00011348\U0001134b-\U0001134d\U00011357\U00011362-\U00011363\U00011366-\U0001136c\U00011370-\U00011374'
    || '\U000113b8-\U000113c0\U000113c2\U000113c5\U000113c7-\U000113ca\U000113cc-\U000113d0\U000113d2\U000113e1-\U000113e2'
    || '\U00011435-\U00011446\U0001145e\U000114b0-\U000114c3\U000115af-\U000115b5\U000115b8-\U000115c0\U000115dc-\U000115dd'
    || '\U00011630-\U00011640\U000116ab-\U000116b7\U0001171d-\U0001172b\U0001182c-\U0001183a\U00011930-\U00011935\U00011937-\U00011938'
    || '\U0001193b-\U0001193e\U00011940\U00011942-\U00011943\U000119d1-\U000119d7\U000119da-\U000119e0\U000119e4\U00011a01-\U00011a0a'
    || '\U00011a33-\U00011a39\U00011a3b-\U00011a3e\U00011a47\U00011a51-\U00011a5b\U00011a8a-\U00011a99\U00011c2f-\U00011c36'
    || '\U00011c38-\U00011c3f\U00011c92-\U00011ca7\U00011ca9-\U00011cb6\U00011d31-\U00011d36\U00011d3a\U00011d3c-\U00011d3d'
    || '\U00011d3f-\U00011d45\U00011d47\U00011d8a-\U00011d8e\U00011d90-\U00011d91\U00011d93-\U00011d97\U00011ef3-\U00011ef6'
    || '\U00011f00-\U00011f01\U00011f03\U00011f34-\U00011f3a\U00011f3e-\U00011f42\U00011f5a\U00013440\U00013447-\U00013455'
    || '\U0001611e-\U0001612f\U00016af0-\U00016af4\U00016b30-\U00016b36\U00016f4f\U00016f51-\U00016f87\U00016f8f-\U00016f92\U00016fe4'
    || '\U00016ff0-\U00016ff1\U0001bc9d-\U0001bc9e\U0001cf00-\U0001cf2d\U0001cf30-\U0001cf46\U0001d165-\U0001d169\U0001d16d-\U0001d172'
    || '\U0001d17b-\U0001d182\U0001d185-\U0001d18b\U0001d1aa-\U0001d1ad\U0001d242-\U0001d244\U0001da00-\U0001da36\U0001da3b-\U0001da6c'
    || '\U0001da75\U0001da84\U0001da9b-\U0001da9f\U0001daa1-\U0001daaf\U0001e000-\U0001e006\U0001e008-\U0001e018\U0001e01b-\U0001e021'
    || '\U0001e023-\U0001e024\U0001e026-\U0001e02a\U0001e08f\U0001e130-\U0001e136\U0001e2ae\U0001e2ec-\U0001e2ef\U0001e4ec-\U0001e4ef'
    || '\U0001e5ee-\U0001e5ef\U0001e8d0-\U0001e8d6\U0001e944-\U0001e94a\U000e0100-\U000e01ef'
    || ']{4}')
$$;
revoke all on function private.stacked_marks(text) from public,anon,authenticated,service_role;
grant execute on function private.stacked_marks(text) to service_role;

-- 4. The guard: no saved line may break the rule before it is added (5).
do $$
begin
  if exists(select 1 from public.pet_words w cross join lateral jsonb_array_elements(w.lines) as l(line)
      where private.stacked_marks(l.line#>>'{}')) then
    raise exception 'pet lines with stacked marks exist';
  end if;
end $$;

-- 5. The line rule (74-pets-fox.sql, A2; equal to petLineOf in the domain), now without stacked marks. ACL as that file states it.
create or replace function private.valid_pet_lines(lines jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select case when jsonb_typeof(lines) is distinct from 'array' then false else jsonb_array_length(lines)<=3 and not exists(
    select 1 from jsonb_array_elements(lines) as l(line) where jsonb_typeof(l.line)<>'string'
      or char_length(l.line#>>'{}') not between 1 and 60
      or (l.line#>>'{}') collate "C" ~ '[\u0001-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]'
      or (l.line#>>'{}') collate "C" ~ '^[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]|[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]$'
      or private.stacked_marks(l.line#>>'{}')) end
$$;
revoke all on function private.valid_pet_lines(jsonb) from public,anon,authenticated,service_role;
grant execute on function private.valid_pet_lines(jsonb) to service_role;

-- 6. The callers, each restated from 74-pets-fox.sql to call the helpers, with no other change.
-- The name rule on each pet's words (A4), after private.valid_pet_name.
alter table public.pet_words drop constraint if exists pet_words_name_check,
  add constraint pet_words_name_check check (name is null or private.valid_pet_name(name));

-- set-pet (A6): the name through private.valid_pet_name. ACL as that file states it.
create or replace function public.set_pet(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; stored public.pet_words%rowtype;
  chosen_pet text; chosen_coat text; chosen_stays boolean; reply jsonb; receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if jsonb_typeof(input) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' or input-'command' <> '{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=set_pet.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if c-array['kind','operationId','pet','name','lines','coat','stays'] <> '{}'::jsonb
    or not (c ?& array['kind','operationId','pet','name','lines','coat','stays'])
    or c->>'kind' is distinct from 'set-pet' or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'pet') <> 'string' or not private.pet_coats() ? (c->>'pet')
    or jsonb_typeof(c->'name') not in ('null','string')
    or (jsonb_typeof(c->'name')='string' and not private.valid_pet_name(c->>'name'))
    or not private.valid_pet_lines(c->'lines')
    or jsonb_typeof(c->'coat') not in ('null','string')
    or (jsonb_typeof(c->'coat')='string' and not (private.pet_coats()->(c->>'pet')) ? (c->>'coat'))
    or jsonb_typeof(c->'stays') <> 'boolean' then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  chosen_pet:=c->>'pet'; chosen_coat:=c->>'coat'; chosen_stays:=(c->'stays')::boolean;
  select * into g from public.gladiators where owner_id=actor_id for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if not private.owns_payment_look(actor_id,chosen_pet)
    or (chosen_coat is not null and not private.owns_payment_look(actor_id,'coat:'||chosen_pet||':'||chosen_coat)) then
    return jsonb_build_object('ok',false,'code','not-owned');
  end if;
  reply:=jsonb_build_object('pet',chosen_pet,'name',c->'name','lines',c->'lines','coat',c->'coat','stays',c->'stays');
  -- No row yet reads as no name, no lines and the pet's own colors.
  select * into stored from public.pet_words w where w.gladiator_id=g.id and w.pet=chosen_pet;
  if (stored.name,coalesce(stored.lines,'[]'::jsonb),stored.coat,g.look_pet_stays)
      is not distinct from (c->>'name',c->'lines',chosen_coat,chosen_stays) then
    return jsonb_build_object('ok',true,'value',reply);
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  if (stored.name,coalesce(stored.lines,'[]'::jsonb),stored.coat) is distinct from (c->>'name',c->'lines',chosen_coat) then
    insert into public.pet_words(gladiator_id,pet,name,lines,coat,updated_at_ms)
      values(g.id,chosen_pet,c->>'name',c->'lines',chosen_coat,private.planning_now_ms())
      on conflict (gladiator_id,pet) do update set name=excluded.name,lines=excluded.lines,coat=excluded.coat,
        updated_at_ms=excluded.updated_at_ms;
  end if;
  if g.look_pet_stays is distinct from chosen_stays then
    update public.gladiators set look_pet_stays=chosen_stays where id=g.id;
  end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',reply);
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.set_pet(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.set_pet(uuid,uuid,jsonb) to service_role;

-- The price list (B1): the shop pets through private.is_pet_shop_sku in both CHECKs.
alter table private.entitlement_products drop constraint if exists entitlement_products_check,
  add constraint entitlement_products_check check (case product_type
    when 'existing-paid' then sku in ('supporter-banner','camp-dog','bag-slots')
    when 'season-pass' then sku collate "C" ~ '^season-pass-[a-z0-9]+(-[a-z0-9]+)*$' and char_length(sku)<=60
    when 'season-reward' then sku in ('oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer',
      'winter-supporter')
    when 'skin' then sku in ('skin:ashroad-ronin','skin:threadstep-ninja','skin:bellgrove-guardian')
    when 'event-skin' then sku in ('skin:copper-lantern','skin:saturnalia-reveler','skin:frostbell-legionary','skin:yule-night-watch')
    when 'weapon-skin' then sku in ('weapon-skin:firebird-sword','weapon-skin:firebird-axe','weapon-skin:firebird-spear',
      'weapon-skin:firebird-bow','weapon-skin:frostglass-sword','weapon-skin:frostglass-axe','weapon-skin:frostglass-spear',
      'weapon-skin:frostglass-bow','weapon-skin:wildthorn-sword','weapon-skin:wildthorn-axe','weapon-skin:wildthorn-spear',
      'weapon-skin:wildthorn-bow')
    when 'dye' then sku in ('dye:bronze','dye:silver','dye:white','dye:black','dye:blue','dye:platinum','dye:gold','dye:crimson',
      'dye:jade','dye:violet','dye:emerald')
    when 'dye-pack' then sku in ('dye-pack:metals','dye-pack:royal','dye-pack:nature','dye-pack:night-and-day')
    when 'shop-pet' then private.is_pet_shop_sku(sku)
    when 'pet-coat' then sku in (
      'coat:camp-dog:pearl','coat:camp-dog:ink','coat:camp-dog:honey','coat:camp-dog:lagoon','coat:camp-dog:amethyst',
      'coat:ember-hound:glacier','coat:ember-hound:moss','coat:ember-hound:plum','coat:ember-hound:ink','coat:ember-hound:maple',
      'coat:christmas-deer:pearl','coat:christmas-deer:pine','coat:christmas-deer:chestnut','coat:christmas-deer:azure',
      'coat:christmas-deer:amethyst',
      'coat:winged-cat:silver','coat:winged-cat:ink','coat:winged-cat:sorrel','coat:winged-cat:rose','coat:winged-cat:amethyst',
      'coat:tabby-cat:silver','coat:tabby-cat:ink','coat:tabby-cat:sorrel','coat:tabby-cat:rose','coat:tabby-cat:amethyst',
      'coat:owl:snowy','coat:owl:night','coat:owl:barn','coat:owl:rose','coat:owl:amethyst')
    else false end);
alter table public.paid_catalog drop constraint if exists paid_catalog_product_check,
  add constraint paid_catalog_product_check check (sku in ('supporter-banner','camp-dog','bag-slots')
    or ((left(sku,12)='season-pass-' or starts_with(sku,'skin:')) and max_per_account=1 and renown_price is null)
    or (starts_with(sku,'weapon-skin:') and amount_minor=249 and max_per_account=1 and renown_price is null)
    or (starts_with(sku,'dye:') and amount_minor=99 and max_per_account=1 and renown_price is not distinct from 200)
    or (starts_with(sku,'dye-pack:') and amount_minor=199 and max_per_account=1 and renown_price is null)
    or (private.is_pet_shop_sku(sku) and amount_minor=399 and max_per_account=1 and renown_price is null)
    or (starts_with(sku,'coat:') and amount_minor=199 and max_per_account=1 and renown_price is null));

-- A refunded or revoked cat or owl comes off (B2): the trigger's condition names the shop pets through the helper.
drop trigger if exists clear_revoked_pet on public.entitlements;
create trigger clear_revoked_pet after update of status on public.entitlements
  for each row when (old.status='active' and new.status='revoked'
    and (private.is_pet_shop_sku(new.sku) or starts_with(new.sku,'coat:')))
  execute function private.clear_revoked_pet();

-- The shop read for the 2.0.6 client (B3). ACL as that file states it.
create or replace function public.supporter_shop_v3(actor_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  with owner_orders as not materialized (
    select o.id,o.sku,o.amount_minor,o.currency,o.status,o.created_at_ms,o.paid_at_ms,o.closed_at_ms
    from public.payment_orders o where o.owner_id=$1 and not private.is_event_skin_sku(o.sku)
      and not (private.is_pet_shop_sku(o.sku) or starts_with(o.sku,'coat:'))
  )
  select jsonb_build_object(
    'checkout_enabled',(select s.checkout_enabled from public.payment_settings s where s.singleton),
    'catalog',coalesce((select jsonb_agg(jsonb_build_object('sku',k.sku,'amount_minor',k.amount_minor,'currency',k.currency,
      'renown_price',k.renown_price,'max_per_account',k.max_per_account) order by k.sort,k.sku collate "C")
      from public.paid_catalog k where not private.is_event_skin_sku(k.sku)
        and not (private.is_pet_shop_sku(k.sku) or starts_with(k.sku,'coat:'))),'[]'::jsonb),
    'orders',coalesce((select jsonb_agg(to_jsonb(recent) order by recent.created_at_ms desc,recent.id desc)
      from (select * from owner_orders o order by o.created_at_ms desc,o.id desc limit 20) recent),'[]'::jsonb),
    'unresolved_orders',coalesce((select jsonb_agg(to_jsonb(unresolved) order by unresolved.created_at_ms desc,unresolved.id desc)
      from (select * from owner_orders o where left(o.sku,12)='season-pass-'
        and o.status in ('created','open','capturing','pending','review')
        order by o.created_at_ms desc,o.id desc limit 20) unresolved),'[]'::jsonb))
    where $1 is not null
$$;
revoke all on function public.supporter_shop_v3(uuid) from public,anon,authenticated;
grant execute on function public.supporter_shop_v3(uuid) to service_role;

-- BEGIN SQL75 RESTATEMENTS
-- Latest source: 74-pets-fox.sql (public.supporter_shop_v2): the shop pets through private.is_pet_shop_sku; nothing else changes. ACL
-- as 41-skins.sql states it.
create or replace function public.supporter_shop_v2(actor_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  with owner_orders as not materialized (
    select o.id,o.sku,o.amount_minor,o.currency,o.status,o.created_at_ms,o.paid_at_ms,o.closed_at_ms
    from public.payment_orders o where o.owner_id=$1 and not private.is_event_skin_sku(o.sku)
      and not (starts_with(o.sku,'weapon-skin:') or starts_with(o.sku,'dye:') or starts_with(o.sku,'dye-pack:'))
      and not (private.is_pet_shop_sku(o.sku) or starts_with(o.sku,'coat:'))
  )
  select jsonb_build_object(
    'checkout_enabled',(select s.checkout_enabled from public.payment_settings s where s.singleton),
    'catalog',coalesce((select jsonb_agg(jsonb_build_object('sku',k.sku,'amount_minor',k.amount_minor,'currency',k.currency,
      'renown_price',k.renown_price,'max_per_account',k.max_per_account) order by k.sort,k.sku collate "C")
      from public.paid_catalog k where not private.is_event_skin_sku(k.sku)
        and not (starts_with(k.sku,'weapon-skin:') or starts_with(k.sku,'dye:') or starts_with(k.sku,'dye-pack:'))
        and not (private.is_pet_shop_sku(k.sku) or starts_with(k.sku,'coat:'))),'[]'::jsonb),
    'orders',coalesce((select jsonb_agg(to_jsonb(recent) order by recent.created_at_ms desc,recent.id desc)
      from (select * from owner_orders o order by o.created_at_ms desc,o.id desc limit 20) recent),'[]'::jsonb),
    'unresolved_orders',coalesce((select jsonb_agg(to_jsonb(unresolved) order by unresolved.created_at_ms desc,unresolved.id desc)
      from (select * from owner_orders o where left(o.sku,12)='season-pass-'
        and o.status in ('created','open','capturing','pending','review')
        order by o.created_at_ms desc,o.id desc limit 20) unresolved),'[]'::jsonb))
    where $1 is not null
$$;
revoke all on function public.supporter_shop_v2(uuid) from public,anon,authenticated,service_role;
grant execute on function public.supporter_shop_v2(uuid) to service_role;

-- Latest source: 58-winter-pass-daily-reward.sql (private.title_rules). TITLES_V1's 42 rules: the Camp Advisor (measure award) after
-- Quality Evaluation Lead. ACL as that file states it.
create or replace function private.title_rules() returns jsonb language sql immutable security invoker set search_path='' as $$
  select '[
    {"id":"founder","measure":"founder","threshold":1,"tier":null},
    {"id":"pioneer","measure":"pioneer-release","threshold":1,"tier":null},
    {"id":"old-guard","measure":"days-in-camp","threshold":100,"tier":null},
    {"id":"bannerman","measure":"banner","threshold":1,"tier":null},
    {"id":"game-master","measure":"award","threshold":1,"tier":null},
    {"id":"high-ground","measure":"award","threshold":1,"tier":null},
    {"id":"quality-evaluation-lead","measure":"award","threshold":1,"tier":null},
    {"id":"camp-advisor","measure":"award","threshold":1,"tier":null},
    {"id":"winter-supporter","measure":"season-pass","threshold":1,"tier":null},
    {"id":"wanderer","measure":"expeditions-won","threshold":10,"tier":1},
    {"id":"pathfinder","measure":"expeditions-won","threshold":50,"tier":2},
    {"id":"trailblazer","measure":"expeditions-won","threshold":200,"tier":3},
    {"id":"wolfbane","measure":"woodland-won","threshold":25,"tier":null},
    {"id":"raiders-bane","measure":"outpost-won","threshold":25,"tier":null},
    {"id":"troll-slayer","measure":"mountain-won","threshold":25,"tier":null},
    {"id":"den-breaker","measure":"wolf-den-clears","threshold":1,"tier":null},
    {"id":"warlords-end","measure":"raider-stronghold-clears","threshold":1,"tier":null},
    {"id":"kingslayer","measure":"troll-hall-clears","threshold":1,"tier":null},
    {"id":"dungeoneer","measure":"dungeon-clears","threshold":25,"tier":null},
    {"id":"tiro","measure":"trainings","threshold":10,"tier":1},
    {"id":"disciplined","measure":"trainings","threshold":100,"tier":2},
    {"id":"doctore","measure":"trainings","threshold":400,"tier":3},
    {"id":"bloodied","measure":"arena-wins","threshold":1,"tier":1},
    {"id":"crowd-pleaser","measure":"arena-wins","threshold":25,"tier":2},
    {"id":"lion","measure":"arena-wins","threshold":100,"tier":3},
    {"id":"invictus","measure":"arena-best-streak","threshold":5,"tier":null},
    {"id":"finalist","measure":"tournament-finals","threshold":1,"tier":null},
    {"id":"victor","measure":"tournament-wins","threshold":1,"tier":null},
    {"id":"triumphator","measure":"tournament-wins","threshold":5,"tier":null},
    {"id":"medalist","measure":"season-top-three","threshold":1,"tier":null},
    {"id":"champion","measure":"season-firsts","threshold":1,"tier":null},
    {"id":"thrice-crowned","measure":"season-firsts","threshold":3,"tier":null},
    {"id":"collector","measure":"items-owned","threshold":10,"tier":1},
    {"id":"curator","measure":"items-owned","threshold":40,"tier":2},
    {"id":"antiquarian","measure":"items-owned","threshold":100,"tier":3},
    {"id":"tempered","measure":"tiers-of-one","threshold":3,"tier":null},
    {"id":"connoisseur","measure":"rarities-of-one","threshold":3,"tier":null},
    {"id":"rare-find","measure":"rare-items","threshold":1,"tier":null},
    {"id":"moneyed","measure":"gold-earned","threshold":1000,"tier":1},
    {"id":"patrician","measure":"gold-earned","threshold":4000,"tier":2},
    {"id":"croesus","measure":"gold-earned","threshold":12000,"tier":3},
    {"id":"aerie-rescuer","measure":"prince-tavin-rescued","threshold":1,"tier":null}
  ]'::jsonb
$$;

revoke all on function private.title_rules() from public,anon,authenticated,service_role;
grant execute on function private.title_rules() to service_role;

-- Latest source: 23-awards.sql (private.give_title), with one refusal more: the Camp Advisor has one holder. The other hand-given
-- titles are given as before. ACL as that file states it: the owner's only.
create or replace function private.give_title(gladiator_id uuid, title_id text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare account uuid; worn text; at_ms bigint; added integer;
begin
  if not exists(select 1 from jsonb_array_elements(private.title_rules()) r(rule)
      where r.rule->>'id'=give_title.title_id and r.rule->>'measure'='award') then
    raise exception '% is not a hand-given title',coalesce(give_title.title_id,'null') using errcode='23514';
  end if;
  select g.owner_id into account from public.gladiators g where g.id=give_title.gladiator_id;
  if not found then
    raise exception 'no gladiator %',coalesce(give_title.gladiator_id::text,'null') using errcode='23503';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(account::text,0));
  select g.worn_title into worn from public.gladiators g where g.id=give_title.gladiator_id for update;
  -- SQL75: the Camp Advisor has one holder. Its own lock makes two gives to two gladiators run one after the other; under it, a
  -- holder other than this gladiator refuses the give, writing nothing.
  if give_title.title_id='camp-advisor' then
    perform pg_advisory_xact_lock(hashtextextended('cloudiator-title:camp-advisor',0));
    if exists(select 1 from public.gladiator_titles t where t.title_id=give_title.title_id
        and t.gladiator_id<>give_title.gladiator_id) then
      raise exception '% has one holder',give_title.title_id using errcode='23505';
    end if;
  end if;
  at_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,activity_id,source,detail)
    values(give_title.gladiator_id,give_title.title_id,at_ms,null,'award',null)
    on conflict do nothing;
  get diagnostics added=row_count;
  if added=0 then return jsonb_build_object('ok',true,'given',false,'worn',worn); end if;
  update public.gladiators set worn_title=give_title.title_id where id=give_title.gladiator_id;
  return jsonb_build_object('ok',true,'given',true,'worn',give_title.title_id);
end $$;
revoke all on function private.give_title(uuid,text) from public,anon,authenticated,service_role;
-- END SQL75 RESTATEMENTS

notify pgrst, 'reload schema';
commit;
