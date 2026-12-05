alter table public.teacher_payroll_records
  add column if not exists paid_remarks text not null default '';
