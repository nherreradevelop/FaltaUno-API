import type { DestinoNotificacion } from './notificacion.entidad';

/**
 * CU20 RN2 y RN3: si el usuario silenció la actividad. La implementa ActividadesRepositorio.estaSilenciada;
 * se declara acá para que las notificaciones no dependan del módulo de actividades.
 */
export interface ConsultaDeSilencio {
  estaSilenciada(usuarioId: string, actividadId: string): Promise<boolean>;
}

/**
 * CU20 RN2: los avisos originados por una actividad son los que llevan a ella (acordado con el equipo).
 * Devuelve el id de esa actividad, o null si el aviso no salió de una actividad.
 */
export function actividadDeOrigen(destino: DestinoNotificacion | null): string | null {
  if (destino?.tipo !== 'actividad') {
    return null;
  }
  return destino.id;
}

/** CU20 RN2 y RN3: true si el aviso no debe despacharse porque el usuario silenció su actividad. */
export async function avisoSilenciado(
  silencios: ConsultaDeSilencio | undefined,
  usuarioId: string,
  destino: DestinoNotificacion | null,
): Promise<boolean> {
  const actividadId = actividadDeOrigen(destino);
  if (silencios === undefined || actividadId === null) {
    return false;
  }
  return silencios.estaSilenciada(usuarioId, actividadId);
}
