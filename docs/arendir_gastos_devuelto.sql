-- A Rendir: el dueño puede agregar, editar y eliminar gastos mientras está Devuelto por el evaluador.
-- Antes solo en Pendiente, Aprobado, Pagado y Observado. Los roles privilegiados no cambian.
alter policy arendir_detalle_insert on public.solicitud_arendir_detalle
  with check (exists (select 1 from public.solicitud_arendir a
    where a.id = solicitud_arendir_detalle.solicitud_arendir_id
      and ((a.beneficiario_id = auth.uid() and a.estado in ('Pendiente','Devuelto','Aprobado','Pagado','Observado')) or es_rol_privilegiado())));

alter policy arendir_detalle_update on public.solicitud_arendir_detalle
  using (exists (select 1 from public.solicitud_arendir a
    where a.id = solicitud_arendir_detalle.solicitud_arendir_id
      and ((a.beneficiario_id = auth.uid() and a.estado in ('Pendiente','Devuelto','Aprobado','Pagado','Observado')) or es_rol_privilegiado())));

alter policy arendir_detalle_delete on public.solicitud_arendir_detalle
  using (exists (select 1 from public.solicitud_arendir a
    where a.id = solicitud_arendir_detalle.solicitud_arendir_id
      and ((a.beneficiario_id = auth.uid() and a.estado in ('Pendiente','Devuelto','Aprobado','Pagado','Observado')) or es_rol_privilegiado())));
