import type { Observador } from '../../comun/observable';
import type { Logger } from '../../infra/logger';
import type { ActividadArchivada } from '../actividades/actividades.eventos';

/** Lo que el aviso le pide a las notificaciones del CU40. NotificacionesServicio cumple esta forma. */
export interface NotificadorDeArchivado {
  notificar(usuarioId: string, datos: NotificacionDeArchivado): Promise<unknown>;
}

export interface NotificacionDeArchivado {
  tipo: 'actividadArchivada';
  texto: string;
  /** CU40 FP paso 7: al tocarla, lleva al detalle de la actividad, donde se puede valorar (CU21). */
  destino: { tipo: 'actividad'; id: string };
}

/** CU41 paso 7, CU32 paso 8 y CU21 RN7. Sin datos sensibles (CU40 RN7). */
export function textoDelAvisoDeArchivado(nombreActividad: string): string {
  return `"${nombreActividad}" fue archivada. Ya podés valorar a los demás participantes.`;
}

interface DependenciasAviso {
  notificador: NotificadorDeArchivado;
  logger: Pick<Logger, 'error'>;
}

/**
 * CU41 paso 7 y ER2: observador de actividadArchivada que avisa a cada participante por el CU40.
 * Corre después del commit: si no se puede avisar a alguien, se registra y se sigue con los demás;
 * el archivado no se deshace y esa persona verá el estado actual al abrir la actividad.
 */
export function crearAvisoDeArchivado(dependencias: DependenciasAviso): Observador<ActividadArchivada> {
  return async (evento) => {
    const texto = textoDelAvisoDeArchivado(evento.nombre);
    for (const usuarioId of evento.participantes) {
      try {
        await dependencias.notificador.notificar(usuarioId, {
          tipo: 'actividadArchivada',
          texto,
          destino: { tipo: 'actividad', id: evento.actividadId },
        });
      } catch (error) {
        dependencias.logger.error(
          { evento: 'cu41_aviso_archivado_fallido', err: error, actividadId: evento.actividadId, usuarioId },
          'No se pudo notificar el archivado de la actividad',
        );
      }
    }
  };
}
