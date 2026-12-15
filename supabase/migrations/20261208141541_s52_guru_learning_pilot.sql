begin;
create schema if not exists setu_guru_learning_private;
revoke all on schema setu_guru_learning_private from public, anon, authenticated, service_role;

create table setu_guru_learning_private.pilot_config(
  organization_id uuid primary key references public.organizations(id),
  expert_user_id uuid not null,
  enabled boolean not null default false,
  check (organization_id = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a')
);
create table setu_guru_learning_private.knowledge(
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references setu_guru_learning_private.pilot_config(organization_id),
  family_id uuid not null default gen_random_uuid(),
  version integer not null default 1 check (version>0),
  question text not null check (length(question) between 8 and 500),
  answer text not null check (length(answer) between 10 and 4000),
  source_case_id uuid,
  source text not null check (source in ('text','voice','expert')),
  published_by uuid not null,
  published_at timestamptz not null default now(),
  retired_at timestamptz,
  retired_by uuid,
  unique (family_id,version)
);
create unique index guru_learning_one_active_version
  on setu_guru_learning_private.knowledge(family_id) where retired_at is null;
create unique index guru_learning_one_active_question
  on setu_guru_learning_private.knowledge(organization_id, lower(question)) where retired_at is null;
create table setu_guru_learning_private.daily_signals(
  organization_id uuid not null references setu_guru_learning_private.pilot_config(organization_id),
  event_day date not null,
  topic text not null check (topic in ('packaging','inbound','quotations_orders','other')),
  outcome text not null check (outcome in ('approved_answer','no_approved_answer')),
  n integer not null default 1,
  primary key (organization_id,event_day,topic,outcome)
);
alter table setu_guru_learning_private.pilot_config enable row level security;
alter table setu_guru_learning_private.knowledge enable row level security;
alter table setu_guru_learning_private.daily_signals enable row level security;
revoke all on all tables in schema setu_guru_learning_private from public,anon,authenticated,service_role;

-- Match published question wording, not arbitrary words hidden in an answer.
-- A small packaging glossary lets alternate staff phrasing find the same answer.
create function setu_guru_learning_private.question_lexemes(p_text text) returns tsvector
language sql immutable strict set search_path=pg_catalog as $$
  select to_tsvector('english'::regconfig, regexp_replace(regexp_replace(regexp_replace(
    lower(p_text), '\m(centre|central)\M','center','g'),
    '\m(rollstock|reels?|roll[ -]stock)\M','roll','g'),
    '\m(standup|stand[ -]up)\M','standup','g'))
$$;
create index guru_learning_question_fts on setu_guru_learning_private.knowledge using gin
  (setu_guru_learning_private.question_lexemes(question)) where retired_at is null;

create function public.app_s52_guru_pilot_access(p_actor uuid)
returns table(expert_user_id uuid,can_publish boolean)
language sql stable security definer set search_path=pg_catalog as $$
 select c.expert_user_id, c.expert_user_id=p_actor
 from setu_guru_learning_private.pilot_config c
 where c.organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a' and c.enabled
 and exists(select 1 from public.organization_members m where m.organization_id=c.organization_id and m.user_id=p_actor and m.is_active)
 and exists(select 1 from public.organization_members m where m.organization_id=c.organization_id and m.user_id=c.expert_user_id and m.is_active)
$$;

create function public.app_s52_guru_pilot_publish(
 p_actor uuid,p_question text,p_answer text,p_source text,p_replaces uuid default null,p_source_case uuid default null
) returns table(id uuid,version integer)
language plpgsql security definer set search_path=pg_catalog as $$
declare
  v_org constant uuid := 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
  v_family uuid := gen_random_uuid();
  v_version integer := 1;
  v_prior record;
begin
 if not exists(select 1 from public.app_s52_guru_pilot_access(p_actor) a where a.can_publish) then
   raise exception using errcode='42501',message='Not an authorized Guru teacher.';
 end if;
 p_question := btrim(p_question);
 p_answer := btrim(p_answer);
 if p_question is null or p_answer is null or length(p_question) not between 8 and 500 or length(p_answer) not between 10 and 4000
    or p_source is null or p_source not in ('text','voice','expert') then
   raise exception using errcode='22023',message='Invalid knowledge entry.';
 end if;
 if p_replaces is not null then
   select k.family_id,k.version,k.source_case_id into v_prior from setu_guru_learning_private.knowledge k
   where k.organization_id=v_org and k.id=p_replaces and k.retired_at is null for update;
   if not found then raise exception using errcode='40001',message='Knowledge has already changed.'; end if;
   v_family := v_prior.family_id;
   v_version := v_prior.version+1;
   if p_source='expert' then p_source_case := coalesce(p_source_case,v_prior.source_case_id); end if;
 end if;
 if p_source='expert' then
   if p_source_case is null or not coalesce(public.app_s52_guru_pilot_expert_source(p_actor,p_source_case),false) then
     raise exception using errcode='22023',message='Select a case with your saved expert reply.';
   end if;
 elsif p_source_case is not null then
   raise exception using errcode='22023',message='Only expert answers can link an expert case.';
 end if;
 if p_replaces is not null then
   update setu_guru_learning_private.knowledge k set retired_at=now(),retired_by=p_actor where k.id=p_replaces and k.organization_id=v_org;
 end if;
 return query insert into setu_guru_learning_private.knowledge as k
   (organization_id,family_id,version,question,answer,source,published_by,source_case_id)
   values(v_org,v_family,v_version,p_question,p_answer,p_source,p_actor,p_source_case)
   returning k.id,k.version;
end;
$$;

create function public.app_s52_guru_pilot_retire(p_actor uuid,p_id uuid) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if not exists(select 1 from public.app_s52_guru_pilot_access(p_actor) a where a.can_publish) then
   raise exception using errcode='42501',message='Not an authorized Guru teacher.';
 end if;
 update setu_guru_learning_private.knowledge k set retired_at=now(),retired_by=p_actor
 where k.organization_id='b97913cb-3b95-4247-8ced-ffdc0d392d2a' and k.id=p_id and k.retired_at is null;
 return found;
end;
$$;

create function public.app_s52_guru_pilot_answer(p_actor uuid,p_question text,p_topic text)
returns table(knowledge_id uuid,title text,answer text,version integer)
language plpgsql security definer set search_path=pg_catalog as $$
declare
 v_org constant uuid := 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
 v_terms text[];
 v_query tsquery;
 v_best record;
 v_day date := (now() at time zone 'UTC')::date;
 begin
 if not exists(select 1 from public.app_s52_guru_pilot_access(p_actor)) then return; end if;
 if p_question is null or length(p_question) not between 4 and 500 or p_topic is null
    or p_topic not in ('packaging','inbound','quotations_orders','other') then return; end if;
 select array_agg(q.w) into v_terms
 from unnest(tsvector_to_array(setu_guru_learning_private.question_lexemes(p_question))) as q(w)
 where q.w not in ('do','differ','use','make','need','work','would','can','tell','say','explain');
 if coalesce(cardinality(v_terms),0)>0 then
   select to_tsquery('simple'::regconfig,string_agg(quote_literal(t.w),' | ')) into v_query from unnest(v_terms) as t(w);
   select k.id,k.question,k.answer,k.version into v_best
   from setu_guru_learning_private.knowledge k
   cross join lateral (select
     count(*)::integer n from unnest(tsvector_to_array(setu_guru_learning_private.question_lexemes(k.question))) x(w)
     where x.w=any(v_terms)) as overlap
   where k.organization_id=v_org and k.retired_at is null
     and setu_guru_learning_private.question_lexemes(k.question) @@ v_query
     and (lower(k.question)=lower(btrim(p_question)) or
       (overlap.n>=2 and overlap.n::numeric/cardinality(v_terms)>=0.50 and
        overlap.n::numeric/greatest(1,length(setu_guru_learning_private.question_lexemes(k.question)))>=0.40))
   order by (lower(k.question)=lower(btrim(p_question))) desc,overlap.n desc,
     length(setu_guru_learning_private.question_lexemes(k.question)) asc,k.published_at desc limit 1;
 else
   select k.id,k.question,k.answer,k.version into v_best from setu_guru_learning_private.knowledge k
   where k.organization_id=v_org and k.retired_at is null and lower(k.question)=lower(btrim(p_question)) limit 1;
 end if;
 insert into setu_guru_learning_private.daily_signals as s(organization_id,event_day,topic,outcome)
 values(v_org,v_day,p_topic,case when v_best.id is null then 'no_approved_answer' else 'approved_answer' end)
 on conflict(organization_id,event_day,topic,outcome) do update set n=least(s.n+1,1000000);
 delete from setu_guru_learning_private.daily_signals s where s.organization_id=v_org and s.event_day<v_day-90;
 if v_best.id is not null then return query select v_best.id,v_best.question,v_best.answer,v_best.version; end if;
end;
$$;

create function public.app_s52_guru_pilot_summary(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare v_org constant uuid := 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
begin
 if not exists(select 1 from public.app_s52_guru_pilot_access(p_actor) a where a.can_publish) then
   raise exception using errcode='42501',message='Not an authorized Guru teacher.';
 end if;
 return jsonb_build_object(
   'knowledge',coalesce((select jsonb_agg(to_jsonb(r)) from (
      select k.id,k.question,k.answer,k.version,k.source,k.published_at from setu_guru_learning_private.knowledge k
      where k.organization_id=v_org and k.retired_at is null order by published_at desc limit 100) r),'[]'::jsonb),
   'activity',coalesce((select jsonb_agg(to_jsonb(r)) from (
      select s.topic,s.outcome,sum(s.n) as count from setu_guru_learning_private.daily_signals s
      where s.organization_id=v_org and s.event_day>=(now() at time zone 'UTC')::date-29 group by s.topic,s.outcome) r),'[]'::jsonb),
   'workflow',coalesce((select jsonb_agg(to_jsonb(r)) from (
      select e.event_type,count(*) as count from public.packaging_intelligence_events e
      where e.organization_id=v_org and e.created_at>=now()-interval '30 days'
        and e.event_type in ('generated','feedback','completed','dismissed','expired')
      group by e.event_type) r),'[]'::jsonb)
 );
end;
$$;

revoke all on function public.app_s52_guru_pilot_access(uuid),public.app_s52_guru_pilot_publish(uuid,text,text,text,uuid,uuid),
public.app_s52_guru_pilot_retire(uuid,uuid),public.app_s52_guru_pilot_answer(uuid,text,text),public.app_s52_guru_pilot_summary(uuid)
from public,anon,authenticated,service_role;
grant execute on function public.app_s52_guru_pilot_access(uuid),public.app_s52_guru_pilot_publish(uuid,text,text,text,uuid,uuid),
public.app_s52_guru_pilot_retire(uuid,uuid),public.app_s52_guru_pilot_answer(uuid,text,text),public.app_s52_guru_pilot_summary(uuid)
to service_role;
commit;
