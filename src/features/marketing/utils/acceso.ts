// Quién ve el Dashboard de Marketing: ADMIN y APROBADOR por rol, y cualquier usuario de estas áreas.
// La misma regla está en api/marketing-hoja.ts y api/marketing-mobysuite.ts.
export const AREAS_MARKETING = ['Marketing', 'Comercial']

export const puedeVerMarketing = (rol: number | null, areaMarketing: boolean) => rol === 1 || rol === 9 || areaMarketing
