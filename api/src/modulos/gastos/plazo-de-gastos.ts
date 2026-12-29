import { Actividad } from '../actividades/actividad.entidad';

interface EstadoDeActividad {
  estado: string;
  inicio: Date;
}

/** CU23 RN2, CU24 RN2 y CU25 RN2: por qué no se pueden cargar, editar ni eliminar gastos; null si se puede. */
export function motivoSinGastos({ estado, inicio }: EstadoDeActividad, ahora: Date): string | null {
  if (estado === 'cancelada') return 'La actividad fue cancelada: ya no admite gastos, pero podés registrar pagos pendientes.';
  if (estado === 'archivada') return 'Esta actividad está archivada y ya no admite cambios en sus gastos.';
  if (vencioElPlazo(estado, inicio, ahora)) return 'Terminó el plazo de 14 días para modificar los gastos.';
  return null;
}

/** CU26 RN5 y RN6: se paga antes, durante y también con la actividad cancelada (CU13 RN6). */
export function motivoSinPagos({ estado, inicio }: EstadoDeActividad, ahora: Date): string | null {
  if (estado === 'archivada') return 'La actividad está archivada y ya no admite pagos.';
  if (vencioElPlazo(estado, inicio, ahora)) return 'Terminó el plazo de 14 días para registrar o modificar pagos.';
  return null;
}

/** Iniciada dura 14 días, aunque todavía no haya corrido la tarea de archivado (CU41 RN3). */
function vencioElPlazo(estado: string, inicio: Date, ahora: Date): boolean {
  return estado === 'iniciada' && ahora >= Actividad.calcularFechaLimiteGastos(inicio);
}
