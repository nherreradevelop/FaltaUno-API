import { ErrorPush, type EmisorPush } from './fcm';
import type { NotificacionCreada } from '../modulos/notificaciones/notificaciones.eventos';

/** Android conserva FCM; iOS usa el token Expo con las credenciales APNs configuradas en EAS. */
export class PushMovil implements EmisorPush {
  constructor(private readonly fcm?: EmisorPush) {}

  async enviar(token: string, aviso: NotificacionCreada): Promise<void> {
    if (!/^(ExponentPushToken|ExpoPushToken)\[/.test(token)) {
      if (!this.fcm) throw new ErrorPush(false, 'FCM_SIN_CONFIGURAR');
      return this.fcm.enviar(token, aviso);
    }
    const respuesta = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: token,
        title: 'FaltaUno',
        body: aviso.notificacion.texto,
        sound: 'default',
        data: {
          usuarioId: aviso.usuarioId,
          notificacionId: aviso.notificacion.id,
          destinoTipo: aviso.notificacion.destino?.tipo ?? '',
          // CU06 v2: el destino solicitudesAmistad no tiene id
          destinoId: aviso.notificacion.destino && 'id' in aviso.notificacion.destino ? aviso.notificacion.destino.id : '',
        },
      }),
    });
    const cuerpo = (await respuesta.json()) as { data?: { status?: string; details?: { error?: string } } };
    if (!respuesta.ok || cuerpo.data?.status !== 'ok') {
      const codigo = cuerpo.data?.details?.error ?? 'EXPO_ERROR';
      throw new ErrorPush(codigo === 'DeviceNotRegistered', codigo);
    }
  }
}
