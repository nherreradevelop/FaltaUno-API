import { Observable } from '../../comun/observable';
import type { Logger } from '../../infra/logger';

/** CU06 FP paso 5: se registró una solicitud nueva. Se emite después de guardarla. */
export interface SolicitudAmistadEnviada {
  solicitudId: string;
  solicitanteId: string;
  destinatarioId: string;
}

/** CU06 A1 paso 6: el destinatario aceptó la solicitud. Se emite después del commit. */
export interface SolicitudAmistadAceptada {
  solicitudId: string;
  solicitanteId: string;
  destinatarioId: string;
}

/** CU06 A4 (v3): quien la envió canceló la solicitud. Se emite después del commit. */
export interface SolicitudAmistadCancelada {
  solicitudId: string;
  solicitanteId: string;
  destinatarioId: string;
}

/**
 * CU06: cualquier cambio en el vínculo entre dos usuarios (enviar, aceptar, rechazar, cancelar o eliminar).
 * Sirve para que las pantallas de Amigos y el indicador del otro usuario se actualicen en vivo; no genera notificaciones (RN5).
 */
export interface AmistadCambiada {
  /** Quien hizo el cambio: su propia pantalla ya lo refleja con la respuesta. */
  autorId: string;
  /** El otro usuario, al que hay que avisarle que vuelva a consultar. */
  otroUsuarioId: string;
}

/** Evento en tiempo real que reciben los clientes para volver a consultar Amigos y su indicador (sin datos). */
export const EVENTO_AMIGOS_ACTUALIZADOS = 'amigos:actualizados';

/** Eventos de dominio del módulo de amigos. Los observadores se conectan en suscripciones.ts. */
export interface EventosDeAmigos {
  solicitudEnviada: Observable<SolicitudAmistadEnviada>;
  solicitudAceptada: Observable<SolicitudAmistadAceptada>;
  solicitudCancelada: Observable<SolicitudAmistadCancelada>;
  amistadCambiada: Observable<AmistadCambiada>;
}

export function crearEventosDeAmigos(logger: Pick<Logger, 'error'>): EventosDeAmigos {
  // Un observador que falla no deshace la operación sobre la amistad (CU06 ER2): solo se registra
  return {
    solicitudEnviada: new Observable<SolicitudAmistadEnviada>((error, evento) =>
      logger.error(
        { evento: 'observador_solicitud_amistad_enviada_fallido', err: error, solicitudId: evento.solicitudId },
        'Falló un observador de solicitudAmistadEnviada',
      ),
    ),
    solicitudAceptada: new Observable<SolicitudAmistadAceptada>((error, evento) =>
      logger.error(
        { evento: 'observador_solicitud_amistad_aceptada_fallido', err: error, solicitudId: evento.solicitudId },
        'Falló un observador de solicitudAmistadAceptada',
      ),
    ),
    solicitudCancelada: new Observable<SolicitudAmistadCancelada>((error, evento) =>
      logger.error(
        { evento: 'observador_solicitud_amistad_cancelada_fallido', err: error, solicitudId: evento.solicitudId },
        'Falló un observador de solicitudAmistadCancelada',
      ),
    ),
    amistadCambiada: new Observable<AmistadCambiada>((error, evento) =>
      logger.error(
        { evento: 'observador_amistad_cambiada_fallido', err: error, ...evento },
        'Falló un observador de amistadCambiada',
      ),
    ),
  };
}
