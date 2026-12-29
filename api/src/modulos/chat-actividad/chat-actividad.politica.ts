export interface PeriodoHistorialChat {
  estado: string;
  fechaArchivado?: Date | null;
  fechaCancelacion?: Date | null;
}

/** RN6: lista explícita de estados que admiten escritura. */
export function admiteMensajes(estado: string): boolean {
  return estado === 'programada' || estado === 'iniciada';
}

/** RN5/RNF-16: meses calendario UTC desde el cierre; no desde el envío de cada mensaje. */
export function vencimientoHistorial(actividad: PeriodoHistorialChat, meses: number): Date | null {
  const cierre =
    actividad.estado === 'archivada'
      ? actividad.fechaArchivado
      : actividad.estado === 'cancelada'
        ? actividad.fechaCancelacion
        : null;
  // Una actividad antigua sin fecha de cierre no debe perder información por una fecha inventada.
  if (!cierre) return null;
  const vencimiento = new Date(cierre);
  const dia = vencimiento.getUTCDate();
  vencimiento.setUTCDate(1);
  vencimiento.setUTCMonth(vencimiento.getUTCMonth() + meses);
  const ultimoDia = new Date(Date.UTC(vencimiento.getUTCFullYear(), vencimiento.getUTCMonth() + 1, 0)).getUTCDate();
  vencimiento.setUTCDate(Math.min(dia, ultimoDia));
  return vencimiento;
}
