import { GoogleAuth } from 'google-auth-library';
import type { NotificacionCreada } from '../modulos/notificaciones/notificaciones.eventos';

export class ErrorPush extends Error {
  constructor(
    readonly tokenInvalido: boolean,
    readonly codigo: string,
  ) {
    super(`FCM no confirmó el envío (${codigo}).`);
  }
}

export interface EmisorPush {
  enviar(token: string, aviso: NotificacionCreada): Promise<void>;
}

/** Adaptador FCM HTTP v1: credenciales solo del servidor; nunca devuelve ni registra tokens. */
export class Fcm implements EmisorPush {
  private readonly autenticacion: GoogleAuth;

  constructor(
    private readonly proyectoId: string,
    archivoCredenciales: string,
  ) {
    this.autenticacion = new GoogleAuth({
      keyFile: archivoCredenciales,
      scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
      clientOptions: { transporterOptions: { timeout: 10000 } },
    });
  }

  async enviar(token: string, aviso: NotificacionCreada): Promise<void> {
    const credencial = await this.autenticacion.getAccessToken();
    const { notificacion, usuarioId } = aviso;
    // CU40: FCM tampoco debe conservar un aviso más allá de la retención de la campana.
    const venceEn = new Date(notificacion.creadaEn).getTime() + 30 * 86400000;
    const segundosRestantes = Math.max(0, Math.min(28 * 86400, Math.floor((venceEn - Date.now()) / 1000)));
    const respuesta = await fetch(`https://fcm.googleapis.com/v1/projects/${this.proyectoId}/messages:send`, {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${credencial}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: 'FaltaUno', body: notificacion.texto },
          data: {
            notificacionId: notificacion.id,
            usuarioId,
            destinoTipo: notificacion.destino?.tipo ?? '',
            // CU06 v2: el destino solicitudesAmistad no tiene id
            destinoId: notificacion.destino && 'id' in notificacion.destino ? notificacion.destino.id : '',
          },
          android: {
            priority: 'high',
            ttl: `${segundosRestantes}s`,
            notification: { channel_id: 'faltauno', tag: notificacion.id },
          },
        },
      }),
    });
    if (respuesta.ok) return;
    const cuerpo = (await respuesta.json().catch(() => ({}))) as {
      error?: { status?: string; details?: { errorCode?: string }[] };
    };
    const codigo =
      cuerpo.error?.details?.find((detalle) => detalle.errorCode)?.errorCode ?? cuerpo.error?.status ?? String(respuesta.status);
    throw new ErrorPush(codigo === 'UNREGISTERED', codigo);
  }
}
