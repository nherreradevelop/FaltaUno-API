import type { Observador } from '../../comun/observable';
import type { Logger } from '../../infra/logger';
import type { ParticipanteRemovido } from './actividades.eventos';

/** Lo que el aviso le pide a las notificaciones del CU40. NotificacionesServicio cumple esta forma. */
export interface NotificadorDeRemocion {
  notificar(usuarioId: string, datos: NotificacionDeRemocion): Promise<unknown>;
}

export interface NotificacionDeRemocion {
  tipo: 'participanteRemovido';
  texto: string;
  /** CU40 FP paso 7: lleva al detalle, donde puede volver a unirse si hay cupo (CU31 RN7). */
  destino: { tipo: 'actividad'; id: string };
}

/** CU31 paso 8: el motivo va tal cual lo escribió el organizador, y solo lo recibe el participante removido. */
export function textoDelAvisoDeRemocion(nombreActividad: string, motivo: string | null): string {
  const aviso = `Te removieron de ${nombreActividad}.`;
  if (motivo === null) {
    return aviso;
  }
  return `${aviso} Motivo: ${motivo}`;
}

interface DependenciasAviso {
  notificador: NotificadorDeRemocion;
  logger: Pick<Logger, 'error'>;
}

/**
 * CU31 paso 8 y ER2: observador de participanteRemovido que avisa al participante por el CU40.
 * Corre después del commit: si no se puede avisar, se registra y la remoción se conserva; el participante verá que ya no
 * forma parte la próxima vez que abra la actividad.
 * El aviso llega aunque hubiera silenciado la actividad (decisión del equipo del 20/12/2026): al dejar de participar, su
 * preferencia de silencio se borra con la participación (CU20).
 */
export function crearAvisoDeRemocion(dependencias: DependenciasAviso): Observador<ParticipanteRemovido> {
  return async (evento) => {
    try {
      await dependencias.notificador.notificar(evento.usuarioId, {
        tipo: 'participanteRemovido',
        texto: textoDelAvisoDeRemocion(evento.nombreActividad, evento.motivo),
        destino: { tipo: 'actividad', id: evento.actividadId },
      });
    } catch (error) {
      dependencias.logger.error(
        { evento: 'cu31_aviso_remocion_fallido', err: error, actividadId: evento.actividadId, usuarioId: evento.usuarioId },
        'No se pudo notificar al participante removido',
      );
    }
  };
}
