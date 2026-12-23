import type { Observador } from '../../comun/observable';
import type { Logger } from '../../infra/logger';
import { ESPERAS_ENTRE_REINTENTOS_MS } from '../actividades/aviso-al-organizador';
import type { UsuariosRepositorio } from '../usuarios/usuarios.repositorio';
import type { SolicitudAmistadAceptada, SolicitudAmistadCancelada, SolicitudAmistadEnviada } from './amigos.eventos';
import type { AmigosRepositorio } from './amigos.repositorio';

/**
 * CU06: las dos notificaciones del CU40 que genera este caso de uso (RN5: rechazar, cancelar y eliminar no avisan).
 * v3: si quien envió la solicitud la cancela, se retira la notificación que había recibido el destinatario.
 */
export type NotificacionDeAmistad =
  | {
      tipo: 'solicitudAmistadRecibida';
      texto: string;
      /** CU06 v2: lleva a la pestaña de solicitudes recibidas de la pantalla Amigos. */
      destino: { tipo: 'solicitudesAmistad' };
      /** v3: identifica la notificación para retirarla si se cancela la solicitud (y evita duplicarla al reintentar). */
      claveEntrega: string;
    }
  | {
      tipo: 'solicitudAmistadAceptada';
      texto: string;
      /** Lleva al perfil de quien aceptó. */
      destino: { tipo: 'usuario'; id: string };
    };

/**
 * Lo que los avisos le piden al CU40. Tiene la misma forma que NotificacionesServicio.notificar,
 * así que se le pasa ese servicio tal cual.
 */
export interface NotificadorDeAmistad {
  notificar(usuarioId: string, datos: NotificacionDeAmistad): Promise<unknown>;
  /** Borra la notificación del usuario con esa clave, si sigue existiendo, y avisa en vivo a sus dispositivos. */
  retirar(usuarioId: string, claveEntrega: string): Promise<unknown>;
}

interface DependenciasAvisos {
  usuarios: Pick<UsuariosRepositorio, 'buscarPorId'>;
  solicitudes: Pick<AmigosRepositorio, 'buscarPorId'>;
  notificador: NotificadorDeAmistad;
  logger: Pick<Logger, 'warn' | 'error'>;
  /** Se reemplaza en las pruebas para no esperar de verdad. */
  esperar?: (milisegundos: number) => Promise<void>;
}

/** CU06 FP paso 5 (acordado con el equipo). */
export function textoDeSolicitudRecibida(nombreSolicitante: string): string {
  return `${nombreSolicitante} te envió una solicitud de amistad.`;
}

/** v3: clave de la notificación de solicitud recibida. Cada solicitud tiene su id, así que no se repite. */
export function claveDeSolicitudRecibida(solicitudId: string): string {
  return `solicitudAmistad:${solicitudId}`;
}

/** CU06 A1 paso 6 (acordado con el equipo). */
export function textoDeSolicitudAceptada(nombreDestinatario: string): string {
  return `${nombreDestinatario} aceptó tu solicitud de amistad.`;
}

/**
 * CU06 FP paso 5, A1 paso 6, A4 paso 4 (v3) y ER2: observadores que avisan por el CU40.
 * Corren después de guardar y en segundo plano: si fallan, se registra y se reintenta, pero la amistad no cambia.
 * Reintenta con las mismas esperas que el aviso del CU11.
 */
export function crearAvisosDeAmistad(dependencias: DependenciasAvisos): {
  alEnviarSolicitud: Observador<SolicitudAmistadEnviada>;
  alAceptarSolicitud: Observador<SolicitudAmistadAceptada>;
  alCancelarSolicitud: Observador<SolicitudAmistadCancelada>;
} {
  const esperar = dependencias.esperar ?? esperarMilisegundos;

  async function avisarConReintentos(nombreDelEvento: string, evento: object, intentar: () => Promise<void>): Promise<void> {
    for (let intento = 0; intento <= ESPERAS_ENTRE_REINTENTOS_MS.length; intento++) {
      try {
        await intentar();
        return;
      } catch (error) {
        const quedanReintentos = intento < ESPERAS_ENTRE_REINTENTOS_MS.length;
        // ER2: se registra el error; la solicitud o la amistad ya quedaron guardadas
        dependencias.logger.error(
          { evento: nombreDelEvento, err: error, intento: intento + 1, quedanReintentos, ...evento },
          'No se pudo generar la notificación de amistad',
        );
        if (!quedanReintentos) {
          return;
        }
        await esperar(ESPERAS_ENTRE_REINTENTOS_MS[intento]);
      }
    }
  }

  /** Nombre de quien generó el aviso, o null si cerró su cuenta en el medio (CU33): entonces no se avisa. */
  async function buscarNombre(usuarioId: string, evento: object): Promise<string | null> {
    const usuario = await dependencias.usuarios.buscarPorId(usuarioId);
    if (usuario === null) {
      dependencias.logger.warn({ evento: 'cu06_aviso_sin_usuario', ...evento }, 'No se avisó: el usuario ya no existe');
      return null;
    }
    return usuario.nombre;
  }

  return {
    alEnviarSolicitud: (evento) =>
      avisarConReintentos('cu06_aviso_solicitud_fallido', evento, async () => {
        // v3: si se canceló antes de avisar (por ejemplo, entre reintentos), no se crea una notificación sin solicitud
        const solicitud = await dependencias.solicitudes.buscarPorId(evento.solicitudId);
        if (solicitud === null || !solicitud.estaPendiente()) return;
        const nombre = await buscarNombre(evento.solicitanteId, evento);
        if (nombre === null) return;
        await dependencias.notificador.notificar(evento.destinatarioId, {
          tipo: 'solicitudAmistadRecibida',
          texto: textoDeSolicitudRecibida(nombre),
          destino: { tipo: 'solicitudesAmistad' },
          claveEntrega: claveDeSolicitudRecibida(evento.solicitudId),
        });
      }),

    alAceptarSolicitud: (evento) =>
      avisarConReintentos('cu06_aviso_aceptacion_fallido', evento, async () => {
        const nombre = await buscarNombre(evento.destinatarioId, evento);
        if (nombre === null) return;
        await dependencias.notificador.notificar(evento.solicitanteId, {
          tipo: 'solicitudAmistadAceptada',
          texto: textoDeSolicitudAceptada(nombre),
          destino: { tipo: 'usuario', id: evento.destinatarioId },
        });
      }),

    // A4 paso 4 (v3): se borra aunque el destinatario ya la haya leído, porque la solicitud ya no existe
    alCancelarSolicitud: (evento) =>
      avisarConReintentos('cu06_retiro_aviso_solicitud_fallido', evento, async () => {
        await dependencias.notificador.retirar(evento.destinatarioId, claveDeSolicitudRecibida(evento.solicitudId));
      }),
  };
}

function esperarMilisegundos(milisegundos: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milisegundos));
}
