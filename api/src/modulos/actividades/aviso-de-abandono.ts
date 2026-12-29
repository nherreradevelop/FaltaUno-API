import type { Observador } from '../../comun/observable';
import type { Logger } from '../../infra/logger';
import type { ParticipanteAbandono } from './actividades.eventos';
import type { ActividadesRepositorio } from './actividades.repositorio';

/** Lo que el aviso le pide a las notificaciones del CU40. NotificacionesServicio cumple esta forma. */
export interface NotificadorDeAbandono {
  notificar(
    usuarioId: string,
    datos: { tipo: 'participanteAbandono'; texto: string; destino: { tipo: 'actividad'; id: string } },
  ): Promise<unknown>;
}

interface DependenciasAviso {
  actividades: Pick<ActividadesRepositorio, 'buscarDatosDelAviso'>;
  notificador: NotificadorDeAbandono;
  logger: Pick<Logger, 'error'>;
}

/** CU12 paso 10: avisa al organizador. Corre después del commit: si falla, la salida se conserva. */
export function crearAvisoDeAbandono({ actividades, notificador, logger }: DependenciasAviso): Observador<ParticipanteAbandono> {
  return async ({ actividadId, usuarioId, organizadorId }) => {
    if (organizadorId === null) return; // CU33: el organizador cerró su cuenta
    try {
      const datos = await actividades.buscarDatosDelAviso(actividadId, usuarioId);
      if (datos === null) return;
      await notificador.notificar(organizadorId, {
        tipo: 'participanteAbandono',
        texto: `${datos.nombreParticipante} salió de ${datos.nombreActividad}.`,
        destino: { tipo: 'actividad', id: actividadId },
      });
    } catch (error) {
      logger.error(
        { evento: 'cu12_aviso_organizador_fallido', err: error, actividadId, usuarioId },
        'No se pudo avisar al organizador que un participante salió',
      );
    }
  };
}
