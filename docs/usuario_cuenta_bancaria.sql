-- Cuentas bancarias personales de cada usuario (para A Rendir, Reembolso y Caja Chica)
create table public.usuario_cuenta_bancaria (
  id bigint generated always as identity primary key,
  usuario_id uuid not null references public.usuario(id) on delete cascade,
  banco text not null check (banco <> '' and banco <> 'Cuenta Recaudadora'),
  numero_cuenta text not null check (numero_cuenta ~ '^[0-9]{10,20}$'),
  moneda text not null default 'PEN' check (moneda in ('PEN','USD')),
  principal boolean not null default false,
  fecha_creacion timestamptz not null default now(),
  unique (usuario_id, moneda, numero_cuenta)
);
create unique index usuario_cuenta_principal_uidx on public.usuario_cuenta_bancaria (usuario_id, moneda) where principal;

alter table public.usuario_cuenta_bancaria enable row level security;
revoke all on public.usuario_cuenta_bancaria from anon;

create policy usuario_cuenta_propia_o_admin on public.usuario_cuenta_bancaria
  for all to authenticated
  using (usuario_id = auth.uid() or exists (select 1 from public.usuario_rol r where r.usuario = auth.uid() and r.rol = 1))
  with check (usuario_id = auth.uid() or exists (select 1 from public.usuario_rol r where r.usuario = auth.uid() and r.rol = 1));

-- Una sola principal por usuario y moneda; la primera queda como principal
create function public.fn_usuario_cuenta_principal() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' and not exists (
    select 1 from usuario_cuenta_bancaria where usuario_id = new.usuario_id and moneda = new.moneda and principal
  ) then
    new.principal := true;
  end if;
  if new.principal then
    update usuario_cuenta_bancaria set principal = false
     where usuario_id = new.usuario_id and moneda = new.moneda and id <> new.id and principal;
  end if;
  return new;
end $$;

create trigger trg_usuario_cuenta_principal before insert or update on public.usuario_cuenta_bancaria
  for each row execute function public.fn_usuario_cuenta_principal();

-- Si se elimina la principal, pasa a serlo la más antigua que quede
create function public.fn_usuario_cuenta_reemplazo() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.principal then
    update usuario_cuenta_bancaria set principal = true
     where id = (select id from usuario_cuenta_bancaria where usuario_id = old.usuario_id and moneda = old.moneda order by id limit 1);
  end if;
  return null;
end $$;

create trigger trg_usuario_cuenta_reemplazo after delete on public.usuario_cuenta_bancaria
  for each row execute function public.fn_usuario_cuenta_reemplazo();

-- Carga inicial: la última cuenta que usó cada Usuario/Admin, por moneda
with usos as (
  select a.beneficiario_id uid, a.banco, a.numero_cuenta num, a.moneda, a.fecha_creacion::timestamptz f
    from public.solicitud_arendir a join public.usuario u on u.id = a.beneficiario_id
   where a.estado not in ('Cancelado','Rechazado')
     and (a.beneficiario_nombre is null or upper(trim(a.beneficiario_nombre)) = upper(trim(u.nombre_completo)))
     and length(coalesce(a.beneficiario_dni,'')) <> 11
  union all
  select beneficiario_id, banco, numero_cuenta, moneda, fecha_creacion::timestamptz
    from public.solicitud_reembolso where estado not in ('Cancelado','Rechazado')
  union all
  select responsable_id, banco, cuenta_bbva, 'PEN', fecha_creacion::timestamptz
    from public.caja_chica where estado not in ('Cancelado','Rechazado')
)
insert into public.usuario_cuenta_bancaria (usuario_id, banco, numero_cuenta, moneda, principal)
select distinct on (o.uid, o.moneda) o.uid, o.banco, o.num, o.moneda, true
  from usos o
 where o.banco <> '' and o.banco <> 'Cuenta Recaudadora' and o.num ~ '^[0-9]{10,20}$'
   and exists (select 1 from public.usuario_rol r where r.usuario = o.uid and r.rol in (1,11))
 order by o.uid, o.moneda, o.f desc;

-- Cuenta por empresa para Caja Chica (migración usuario_cuenta_empresa_caja_chica, ya aplicada)
alter table public.usuario_cuenta_bancaria
  add column proyecto_id bigint references public.proyecto(id) on delete set null,
  add column proyecto_partida_id bigint references public.proyecto_partida(id) on delete set null,
  add constraint usuario_cuenta_empresa_solo_soles check (proyecto_id is null or moneda = 'PEN');
create unique index usuario_cuenta_empresa_uidx on public.usuario_cuenta_bancaria
  (usuario_id, proyecto_id, coalesce(proyecto_partida_id, 0)) where proyecto_id is not null;
