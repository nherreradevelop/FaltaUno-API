import type { AvisadorEnVivo } from '../../infra/tiempo-real';
import type { Logger } from '../../infra/logger';
import type { AccesoChatRepositorio } from './acceso-chat.repositorio';
import type { EventoChatActividad } from './chat-actividad.servicio';
import type { PushServicio } from '../notificaciones/push.servicio';
import type { ConsultaDeSilencio } from '../notificaciones/silencio-de-actividad';

/** ER2: avisos posteriores a la persistencia, sin contenido privado y con fallos aislados por destinatario/canal. */
export class ChatActividadObservador {
  constructor(
    private readonly acceso: Pick<AccesoChatRepositorio, 'destinatarios'>,
    private readonly vivo: AvisadorEnVivo,
    private readonly logger: Pick<Logger, 'error'>,
    private readonly push?: Pick<PushServicio, 'encolar'>,
    private readonly silencios?: ConsultaDeSilencio,
  ) {}
  async actualizar(evento: EventoChatActividad): Promise<void> {
    const usuarios = await this.acceso.destinatarios(evento.actividadId);
    const avisos = usuarios.flatMap((usuarioId) => [
      Promise.resolve().then(() =>
        this.vivo.emitirAUsuario(usuarioId, 'chatActividad:actualizada', { actividadId: evento.actividadId }),
      ),
      Promise.resolve().then(async () => {
        if (!this.push || usuarioId === evento.emisorId || (await this.silencios?.estaSilenciada(usuarioId, evento.actividadId)))
          return;
        await this.push.encolar({
          usuarioId,
          notificacion: {
            id: evento.mensajeId,
            tipo: 'mensajeActividad',
            texto: 'Hay un mensaje nuevo en el chat de tu actividad.',
            destino: { tipo: 'actividad', id: evento.actividadId },
            leida: false,
            creadaEn: evento.enviadoEn,
          },
        });
      }),
    ]);
    const resultados = await Promise.allSettled(avisos);
    for (const resultado of resultados)
      if (resultado.status === 'rejected') {
        this.logger.error({ evento: 'chat_actividad_aviso_error' }, 'No se pudo entregar un aviso. El mensaje se conserva.');
      }
  }
}
