create policy "admin can insert audit log"
  on public.audit_log
  for insert
  to public
  with check (my_role() = 'Admin');
