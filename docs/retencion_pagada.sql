-- Retenciones pagadas a SUNAT (se pagan aparte, después de pagar al proveedor).
-- Agrega columnas, restringe quién puede marcarlas (ADMIN 1 y Contabilidad 10) y las registra en la Bitácora.
-- No modifica ningún monto ni pago existente.

alter table public.solicitud
  add column if not exists retencion_pagada boolean not null default false,
  add column if not exists fecha_pago_retencion date,
  add column if not exists cuenta_pago_retencion_id bigint references public.cuenta_bancaria(id),
  add column if not exists usuario_pago_retencion uuid,
  add column if not exists monto_retencion_pagado_pen numeric;  -- solo documentos en dólares

create or replace function public.fn_retencion_validar()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if tg_op = 'UPDATE'
     and (new.retencion_pagada, new.monto_retencion_pagado_pen, new.fecha_pago_retencion, new.cuenta_pago_retencion_id, new.usuario_pago_retencion)
         is not distinct from
         (old.retencion_pagada, old.monto_retencion_pagado_pen, old.fecha_pago_retencion, old.cuenta_pago_retencion_id, old.usuario_pago_retencion) then
    return new;
  end if;
  if tg_op = 'INSERT' and not new.retencion_pagada and new.fecha_pago_retencion is null then
    return new;
  end if;

  -- Sin sesión (SQL Editor / servicio) se permite, para correcciones
  if auth.uid() is not null
     and not exists (select 1 from public.usuario_rol ur where ur.usuario = auth.uid() and ur.rol in (1, 10)) then
    raise exception 'Solo Contabilidad o ADMIN pueden registrar el pago de la retención' using errcode = '42501';
  end if;

  if new.retencion_pagada and (new.fecha_pago_retencion is null or coalesce(new.monto_retencion, 0) <= 0) then
    raise exception 'Para marcar la retención pagada se necesita la fecha y un monto de retención';
  end if;

  if new.retencion_pagada and new.moneda = 'USD' and coalesce(new.monto_retencion_pagado_pen, 0) <= 0 then
    raise exception 'La retención es en dólares: indica el monto pagado en soles';
  end if;

  if new.retencion_pagada then
    new.usuario_pago_retencion := coalesce(auth.uid(), new.usuario_pago_retencion);
  end if;
  return new;
end;
$function$;

revoke all on function public.fn_retencion_validar() from public, anon, authenticated;

drop trigger if exists trg_retencion_validar on public.solicitud;
create trigger trg_retencion_validar
  before insert or update on public.solicitud
  for each row execute function public.fn_retencion_validar();

create or replace function public.fn_bitacora_retencion()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.retencion_pagada and not old.retencion_pagada then
    begin
      insert into public.bitacora_evento (modulo, registro_id, tipo, usuario_id, fecha, detalle, origen)
      values ('solicitud', new.id, 'retencion', auth.uid(), now(),
              'Fecha de pago ' || to_char(new.fecha_pago_retencion, 'DD/MM/YYYY') || ' · '
                || case when new.moneda = 'USD' then '$ ' else 'S/ ' end
                || to_char(new.monto_retencion::numeric, 'FM999,999,990.00')
                || case when new.moneda = 'USD' then ' · pagado en soles S/ ' || to_char(new.monto_retencion_pagado_pen, 'FM999,999,990.00') else '' end,
              'trigger');
    exception when others then
      null;  -- la Bitácora nunca bloquea el registro del pago
    end;
  end if;
  return new;
end;
$function$;

revoke all on function public.fn_bitacora_retencion() from public, anon, authenticated;

drop trigger if exists trg_bitacora_retencion on public.solicitud;
create trigger trg_bitacora_retencion
  after update on public.solicitud
  for each row execute function public.fn_bitacora_retencion();
