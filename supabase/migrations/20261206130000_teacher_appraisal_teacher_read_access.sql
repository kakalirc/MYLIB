-- Expose only each teacher's own immutable finalised appraisal snapshots.
-- Do not grant teacher SELECT access to teacher_appraisals or teacher_appraisal_audit:
-- audit BEFORE values can contain drafts and must remain Admin-only.

create or replace function public.get_my_finalised_teacher_appraisals()
returns table (
  audit_id bigint,
  appraisal_id uuid,
  saved_at timestamptz,
  finalised_at timestamptz,
  period_label text,
  period_start date,
  period_end date,
  snapshot jsonb
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $function$
  select
    a.id as audit_id,
    coalesce(a.entity_id, a.appraisal_id) as appraisal_id,
    a.created_at as saved_at,
    coalesce(
      nullif(a.details->'after'->>'finalised_at', '')::timestamptz,
      a.created_at
    ) as finalised_at,
    period.label as period_label,
    period.start_date as period_start,
    period.end_date as period_end,
    a.details->'after' as snapshot
  from public.teacher_appraisal_audit as a
  join public.profiles as teacher_profile
    on teacher_profile.id = (select auth.uid())
  left join public.teacher_appraisal_periods as period
    on period.id = nullif(a.details->'after'->>'period_id', '')::uuid
  where teacher_profile.role = 'Teacher'
    and coalesce(teacher_profile.archived, false) = false
    and teacher_profile.linked_teacher_id is not null
    and a.entity_type = 'teacher_appraisals'
    and a.action = 'UPDATE'
    and a.details->'after'->>'status' = 'finalised'
    and a.details->'after'->>'teacher_id' = teacher_profile.linked_teacher_id::text
  order by a.created_at asc, a.id asc;
$function$;

comment on function public.get_my_finalised_teacher_appraisals() is
  'Returns only the authenticated teacher account''s finalised appraisal AFTER snapshots; never exposes audit BEFORE values or draft records.';

revoke all on function public.get_my_finalised_teacher_appraisals() from public;
revoke all on function public.get_my_finalised_teacher_appraisals() from anon;
grant execute on function public.get_my_finalised_teacher_appraisals() to authenticated;
