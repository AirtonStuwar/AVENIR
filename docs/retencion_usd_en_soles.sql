-- Retención de documentos en dólares: el evaluador escribe el tipo de cambio y se guarda la retención en soles
-- (a pagar a SUNAT). Ya aplicado en la base de datos.
alter table public.solicitud
  add column if not exists tipo_cambio_retencion numeric check (tipo_cambio_retencion is null or tipo_cambio_retencion > 0),
  add column if not exists monto_retencion_pen numeric check (monto_retencion_pen is null or monto_retencion_pen >= 0);
notify pgrst, 'reload schema';
