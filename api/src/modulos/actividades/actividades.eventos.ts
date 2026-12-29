import { Observable } from '../../comun/observable';
import type { Logger } from '../../infra/logger';

/** CU10 → CU08: invalida Explorar después de confirmar una nueva actividad. */
export interface ActividadCreada {
  actividadId: string;
}

/**
 * CU11 FP paso 9: un usuario se unió a una actividad.
 * Solo IDs y datos mínimos: cada observador busca lo que necesite.
 */
export interface ParticipanteUnido {
  actividadId: string;
  usuarioId: string;
  /** null si el organizador cerró su cuenta (CU33): no hay a quién avisarle. */
  organizadorId: string | null;
  /** CU11 FP paso 9: la notificación al organizador indica cuántos invitados externos trae. */
  cantidadInvitados: number;
}

/** CU41 paso 7 y CU32 A1: la tarea programada archivó una actividad. Se emite después del commit. */
export interface ActividadArchivada {
  actividadId: string;
  nombre: string;
  /** Usuarios registrados que participan, organizador incluido: a quiénes se avisa. */
  participantes: string[];
}

/**
 * CU31 paso 8: el organizador removió a un participante. Se emite después del commit.
 * Pendiente: CU35 / CU36 – ofrecer los cupos liberados a la lista de espera o sugerir usuarios (RN8), como observadores.
 */
export interface ParticipanteRemovido {
  actividadId: string;
  nombreActividad: string;
  /** El usuario removido: a quién se avisa. */
  usuarioId: string;
  /** Motivo opcional que indicó el organizador; null si no indicó ninguno. */
  motivo: string | null;
  /** Lugares liberados: el participante más sus invitados externos (RN4). */
  cuposLiberados: number;
}

/** CU12 paso 10: un participante salió por su cuenta. Se emite después del commit. */
export interface ParticipanteAbandono {
  actividadId: string;
  usuarioId: string;
  /** null si el organizador cerró su cuenta (CU33): no hay a quién avisarle. */
  organizadorId: string | null;
}

/** CU23 RN8: cambió quiénes participan y con eso los gastos. Refresca las pantallas abiertas de la actividad. */
export interface GastosRecalculados {
  actividadId: string;
}

/** Eventos de dominio del módulo de actividades. Los observadores se conectan en suscripciones.ts. */
export interface EventosDeActividades {
  actividadCreada: Observable<ActividadCreada>;
  participanteUnido: Observable<ParticipanteUnido>;
  actividadArchivada: Observable<ActividadArchivada>;
  participanteRemovido: Observable<ParticipanteRemovido>;
  participanteAbandono: Observable<ParticipanteAbandono>;
  gastosRecalculados: Observable<GastosRecalculados>;
}

export function crearEventosDeActividades(logger: Pick<Logger, 'error'>): EventosDeActividades {
  return {
    actividadCreada: new Observable<ActividadCreada>((error, evento) =>
      logger.error(
        { evento: 'observador_actividad_creada_fallido', err: error, actividadId: evento.actividadId },
        'Falló un observador de actividadCreada',
      ),
    ),
    // Un observador que falla no revierte la incorporación (CU11 RN15): solo se registra
    participanteUnido: new Observable<ParticipanteUnido>((error, evento) =>
      logger.error(
        {
          evento: 'observador_participante_unido_fallido',
          err: error,
          actividadId: evento.actividadId,
          usuarioId: evento.usuarioId,
        },
        'Falló un observador de participanteUnido',
      ),
    ),
    // Un observador que falla no revierte la remoción (CU31 ER2): solo se registra
    participanteRemovido: new Observable<ParticipanteRemovido>((error, evento) =>
      logger.error(
        {
          evento: 'observador_participante_removido_fallido',
          err: error,
          actividadId: evento.actividadId,
          usuarioId: evento.usuarioId,
        },
        'Falló un observador de participanteRemovido',
      ),
    ),
    // Un observador que falla no revierte la salida (CU12): solo se registra
    participanteAbandono: new Observable<ParticipanteAbandono>((error, evento) =>
      logger.error(
        { evento: 'observador_participante_abandono_fallido', err: error, ...evento },
        'Falló un observador de participanteAbandono',
      ),
    ),
    gastosRecalculados: new Observable<GastosRecalculados>((error, evento) =>
      logger.error(
        { evento: 'observador_gastos_recalculados_fallido', err: error, ...evento },
        'Falló un observador de gastosRecalculados',
      ),
    ),
    // Un observador que falla no revierte el archivado (CU41 ER2): solo se registra
    actividadArchivada: new Observable<ActividadArchivada>((error, evento) =>
      logger.error(
        { evento: 'observador_actividad_archivada_fallido', err: error, actividadId: evento.actividadId },
        'Falló un observador de actividadArchivada',
      ),
    ),
  };
}
