import type { AvisadorEnVivo } from '../../infra/tiempo-real';
import type { EventoMensajeria } from './mensajeria.eventos';
import type { PushServicio } from '../notificaciones/push.servicio';

/** CU07 ER2: los avisos corren después del commit. Nunca se crea una notificación en la campana CU40. */
export class MensajeriaObservador {
  constructor(
    private readonly vivo: AvisadorEnVivo,
    private readonly push?: Pick<PushServicio, 'encolar'>,
  ) {}

  actualizar(evento: EventoMensajeria): void {
    const usuarios = evento.tipo === 'mensajeEnviado' ? [evento.emisorId, evento.destinatarioId] : [evento.usuarioId];
    for (const usuarioId of usuarios)
      this.vivo.emitirAUsuario(usuarioId, 'mensajeria:actualizada', { conversacionId: evento.conversacionId });
  }

  async notificarPush(evento: EventoMensajeria): Promise<void> {
    if (evento.tipo !== 'mensajeEnviado' || !this.push) return;
    await this.push.encolar({
      usuarioId: evento.destinatarioId,
      notificacion: {
        id: evento.mensajeId,
        tipo: 'mensajePrivado',
        texto: 'Recibiste un mensaje nuevo.',
        destino: { tipo: 'conversacion', id: evento.conversacionId },
        leida: false,
        creadaEn: evento.enviadoEn,
      },
    });
  }
}
