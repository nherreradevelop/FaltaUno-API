import { createHash } from 'node:crypto';
import { ErrorPush, type EmisorPush } from '../../infra/fcm';
import type { Logger } from '../../infra/logger';
import type { SesionesRepositorio } from '../auth/sesiones.repositorio';
import type { EntregaPush, PushRepositorio } from './push.repositorio';
import { avisoSilenciado, type ConsultaDeSilencio } from './silencio-de-actividad';

export function hashSesionPush(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

type Repositorio = Pick<
  PushRepositorio,
  'registrar' | 'eliminar' | 'dispositivo' | 'reclamar' | 'finalizar' | 'retirarToken' | 'reintentar' | 'encolar'
>;

/** Registro autenticado y procesamiento de entregas; FCM nunca bloquea el caso de uso que generó el aviso. */
export class PushServicio {
  private procesando = false;
  private detenido = false;

  constructor(
    private readonly repositorio: Repositorio,
    private readonly sesiones: Pick<SesionesRepositorio, 'buscarUsuarioIdPorHash'>,
    private readonly emisor: EmisorPush,
    private readonly logger: Pick<Logger, 'warn' | 'error'>,
    /** CU20 RN3: se vuelve a consultar antes de enviar los avisos que ya estaban en cola. */
    private readonly silencios?: ConsultaDeSilencio,
  ) {}

  async registrar(usuarioId: string, sesion: string, instalacionId: string, token: string): Promise<void> {
    await this.repositorio.registrar({
      _id: instalacionId,
      usuarioId,
      sesionHash: hashSesionPush(sesion),
      token,
      actualizadoEn: new Date(),
    });
  }

  async eliminar(usuarioId: string, sesion: string, instalacionId: string): Promise<void> {
    await this.repositorio.eliminar(instalacionId, usuarioId, hashSesionPush(sesion));
  }

  readonly encolar: PushRepositorio['encolar'] = async (aviso) => {
    await this.repositorio.encolar(aviso);
    void this.procesar();
  };

  iniciar(): () => void {
    const temporizador = setInterval(() => void this.procesar(), 5000);
    temporizador.unref();
    void this.procesar();
    return () => {
      this.detenido = true;
      clearInterval(temporizador);
    };
  }

  async procesar(): Promise<void> {
    if (this.procesando || this.detenido) return;
    this.procesando = true;
    try {
      for (let cantidad = 0; cantidad < 20 && !this.detenido; cantidad++) {
        const entrega = await this.repositorio.reclamar(new Date());
        if (!entrega) break;
        await this.entregar(entrega);
      }
    } catch {
      this.logger.error({ evento: 'push_cola_error' }, 'No se pudo procesar la cola de notificaciones Android.');
    } finally {
      this.procesando = false;
    }
  }

  private async entregar(entrega: EntregaPush): Promise<void> {
    try {
      const dispositivo = await this.repositorio.dispositivo(entrega.instalacionId);
      if (
        !dispositivo ||
        dispositivo.usuarioId !== entrega.usuarioId ||
        dispositivo.sesionHash !== entrega.sesionHash ||
        (await this.sesiones.buscarUsuarioIdPorHash(entrega.sesionHash)) !== entrega.usuarioId
      ) {
        await this.repositorio.finalizar(entrega);
        return;
      }
      // CU20 RN3: la actividad se silenció después de encolar el aviso; se descarta sin enviarlo
      if (await avisoSilenciado(this.silencios, entrega.usuarioId, entrega.notificacion.destino)) {
        await this.repositorio.finalizar(entrega);
        return;
      }
      try {
        await this.emisor.enviar(dispositivo.token, entrega);
      } catch (error) {
        if (error instanceof ErrorPush && error.tokenInvalido) {
          await this.repositorio.retirarToken(dispositivo._id, dispositivo.token);
          await this.repositorio.finalizar(entrega);
          return;
        }
        throw error;
      }
      await this.repositorio.finalizar(entrega);
    } catch {
      await this.repositorio.reintentar(entrega, new Date());
      this.logger.warn(
        { evento: 'push_reintento', notificacionId: entrega.notificacion.id },
        'Se reintentará la entrega Android.',
      );
    }
  }
}
