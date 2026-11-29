-- Restate effective source functions that read the database clock as VOLATILE.
-- No signature, body, privileges or search-path changes.
-- BEGIN SQL52 RESTATEMENTS

-- 35-balance.sql:2673
create or replace function public.gladiator_history_page(gladiator_id uuid, history_kind text, after_ms bigint default null,
  after_entry text default null)
returns table(kind text, entry_id text, activity_id uuid, fought_at_ms bigint, settled_at_ms bigint, result text, success boolean,
  replay_expires_at_ms bigint, arena_mode text, league text, tournament_id text, round text, place integer, expedition_id text,
  opponent jsonb)
language plpgsql volatile security invoker set search_path='' as $$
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
    select d.gladiator_id,d.kind,case when b.bout is null then d.activity_id::text else d.activity_id::text||':'||(b.bout->>'round') end as entry_id,
      d.activity_id,d.fought_at_ms,r.reveal_at_ms as settled_at_ms,
      case when b.bout is null then r.summary->>'result' else b.bout->>'result' end as result,
      case when b.bout is null then (r.summary->'success')='true'::jsonb else b.bout->>'result'='victory' end as success,
      case when k.kept then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric::bigint end as replay_expires_at_ms,
      case when d.kind='arena' and m.mode='unranked' then 'unranked' end as arena_mode,
      d.league,null::text as tournament_id,null::text as round,null::integer as place,d.expedition_id,
      -- The bout's other participant, while the replay is kept: exactly two, exactly one of them this gladiator (an NPC has no id).
      case when k.kept and d.kind='arena' then (select case when jsonb_array_length(l.ps)=2
          and (select count(*) from jsonb_array_elements(l.ps) q where q->>'gladiatorId'=d.gladiator_id::text)=1 then
          (select jsonb_build_object('name',q->>'name','npc',q->>'gladiatorId' is null)
            ||case when m.mode='unranked' and q->>'gladiatorId' is not null and q->>'botTeam'='ludus-nimbus'
              then jsonb_build_object('botTeam','ludus-nimbus') else '{}'::jsonb end
            from jsonb_array_elements(l.ps) q where q->>'gladiatorId' is distinct from d.gladiator_id::text
              and jsonb_typeof(q->'name')='string' and q->>'name'<>'' limit 1) end
        from (select s.stage->'battleLog'->'participants' as ps from public.activity_stages s
          where s.activity_id=d.activity_id and s.stage->>'kind'='bout' and jsonb_typeof(s.stage->'battleLog'->'participants')='array'
            and s.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
            and (b.bout is null or s.ordinal=(b.bout->>'round')::integer)
          order by s.ordinal desc limit 1) l) end as opponent
    from public.result_details d
    join public.recent_results r on r.activity_id=d.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    left join lateral jsonb_array_elements(d.bouts) b(bout) on true
    cross join lateral (select case when b.bout is null then r.summary->>'arenaMode' else b.bout->>'arenaMode' end as mode) m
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

-- 35-balance.sql:2755
create or replace function public.gladiator_history_tally(gladiator_id uuid)
returns table(arena bigint, arena_won bigint, tournament bigint, tournament_won bigint, expedition bigint, expedition_won bigint)
language plpgsql volatile security invoker set search_path='' as $$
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
    select d.kind,case when b.bout is null then r.summary->>'result' else b.bout->>'result' end='victory' as won
    from public.result_details d
    join public.recent_results r on r.activity_id=d.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    left join lateral jsonb_array_elements(d.bouts) b(bout) on true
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

-- 45-pioneer.sql:81
create or replace function private.signup_source_report(week_start date) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  week_start_ms bigint; week_end_ms bigint;
  as_of_ms bigint:=floor(extract(epoch from statement_timestamp())*1000)::bigint;
  launch_ms bigint; covered_from bigint; covered_until bigint; counts jsonb:='[]'::jsonb;
begin
  if week_start is null or not isfinite(week_start) or extract(isodow from week_start)<>1 then
    raise exception using errcode='22023',message='signup report requires a UTC Monday';
  end if;
  week_start_ms:=extract(epoch from (week_start::timestamp at time zone 'UTC'))::bigint*1000;
  week_end_ms:=week_start_ms+604800000;
  select r.switched_at_ms into launch_ms from private.rules_switches r
    where r.version='v3' and private.pioneer_launched();

  if launch_ms is not null then
    covered_from:=greatest(week_start_ms,launch_ms);
    covered_until:=least(week_end_ms,as_of_ms);
    if covered_from>=covered_until or covered_from<=as_of_ms-7776000000 then
      covered_from:=null;
      covered_until:=null;
    else
      with cohort as (
        select s.code,g.owner_id,g.created_at_ms,g.created_at_ms<=as_of_ms-691200000 as mature
        from private.signup_sources s join public.gladiators g on g.id=s.gladiator_id
        where g.created_at_ms>=covered_from and g.created_at_ms<covered_until
          and not exists(select 1 from private.bots b where b.gladiator_id=g.id)
      ), by_code as (
        select c.code,count(*) as signups,count(*) filter (where c.mature) as matured,
          count(*) filter (where c.mature and exists(
            select 1 from public.operation_receipts r
            where r.owner_id=c.owner_id
              and r.created_at>=to_timestamp((c.created_at_ms+604800000)/1000.0)
              and r.created_at<to_timestamp((c.created_at_ms+691200000)/1000.0)
              and r.result->'ok'='true'::jsonb
              and r.request->>'kind' in (
                'edit-schedule','edit-day-schedule','queue-build','cancel-build','set-tournament-opt-in',
                'buy-shop','sell-item','discard-item','create-listing','cancel-listing','buy-listing','buy-back',
                'claim-daily-reward','claim-season-day','claim-season-reward','drink-stamina-potion','salvage-item','forge-upgrade',
                'send-spar-invite','respond-to-spar-invite','cancel-spar-invite','create-dungeon-party',
                'invite-to-dungeon-party','answer-dungeon-party-invite','cancel-dungeon-party-invite',
                'leave-dungeon-party','cancel-dungeon-party'
              )
          )) as day_seven_active
        from cohort c group by c.code
      )
      select coalesce(jsonb_agg(jsonb_build_object('code',b.code,'signups',b.signups,
        'matureSignups',b.matured,'daySevenActive',b.day_seven_active) order by b.code),'[]'::jsonb)
      into counts from by_code b;
    end if;
  end if;

  return jsonb_build_object('cohortStartMs',week_start_ms,'cohortEndMs',week_end_ms,
    'asOfMs',as_of_ms,'coverageStartMs',covered_from,'coverageEndMs',covered_until,'rows',counts);
end $$;

-- 50-raids.sql:283 at e9306df
create or replace function private.raid_week_refusal(owner uuid,target bigint) returns text
language sql volatile security invoker set search_path='' as $$
  select case when w.pending_run_id is not null or w.attempt_reveals_at_ms>least(target*4800000,private.planning_now_ms()) then 'processing'
    when w.cleared then 'raid-cleared' when w.starts_used>=2 then 'raid-attempts-used' end
  from private.raid_weeks w where w.owner_id=owner and w.content='ironwake-redoubt'
    and w.week_start_ms=private.pve30_week_start(target)
$$;

-- 50-raids.sql:333 at e9306df
create or replace function private.raid_ready(gid uuid,choice jsonb,target bigint) returns boolean
language sql volatile security invoker set search_path='' as $$
  select exists(select 1 from private.raid_slot_claims c join private.raid_bookings b on b.id=c.booking_id
    join public.gladiators g on g.id=c.gladiator_id
    where c.gladiator_id=gid and c.slot_index=target and b.slot_index=target and b.status='planned'
      and b.content=choice->>'content' and b.mode=choice->>'mode' and g.level>=private.raid_level(b.content)
      and (b.content<>'ironwake-redoubt' or (private.raid_week_refusal(g.owner_id,target) is null
        and not private.raid_tournament_conflict(g.id,target))))
$$;

-- END SQL52 RESTATEMENTS
