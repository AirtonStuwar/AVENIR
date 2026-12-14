// Quién ve el Dashboard de Marketing y Leads: ADMIN y APROBADOR por rol, y cualquier usuario de estas áreas.
// La misma regla está en api/marketing-hoja.ts, api/marketing-mobysuite.ts y api/mobysuite-leads.ts.
export const AREAS_MARKETING = ['Marketing', 'Comercial']

export const puedeVerMarketing = (rol: number | null, areaMarketing: boolean) => rol === 1 || rol === 9 || areaMarketing
