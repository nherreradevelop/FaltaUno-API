import type { Pool } from 'pg';
import type { Logger } from '../../infra/logger';
import { enTransaccion } from '../../infra/postgres';
import type { ChatActividadRepositorio } from './chat-actividad.repositorio';
import { vencimientoHistorial, type PeriodoHistorialChat } from './chat-actividad.politica';

/** RNF-16: barrido por lotes; solo elimina contenido de actividades cerradas cuyo plazo venció. */
export class RetencionChatActividad {
  private ejecutando = false;
  private cursor?: string;
  constructor(
    private readonly db: Pick<Pool, 'connect'>,
    private readonly mensajes: Pick<ChatActividadRepositorio, 'listarParaRetencion' | 'retirarHistorial'>,
    private readonly meses: number,
    private readonly logger: Pick<Logger, 'error'>,
    private readonly reloj: () => Date = () => new Date(),
  ) {}
  async ejecutar(): Promise<void> {
    if (this.ejecutando) return;
    this.ejecutando = true;
    try {
      // Acota cada pasada a 1000 chats. Conserva el cursor para continuar sin que los primeros bloqueen los demás.
      for (let lote = 0; lote < 10; lote++) {
        const ids = await this.mensajes.listarParaRetencion(this.cursor);
        if (!ids.length) {
          this.cursor = undefined;
          break;
        }
        await enTransaccion(this.db, async (cliente) => {
          const actividades = await cliente.query<PeriodoHistorialChat & { id: string }>(
            `SELECT id, estado, fecha_archivado AS "fechaArchivado", fecha_cancelacion AS "fechaCancelacion"
             FROM actividad WHERE id = ANY($1::uuid[]) ORDER BY id FOR SHARE`,
            [ids],
          );
          const ahora = this.reloj();
          for (const actividad of actividades.rows) {
            const venceEn = vencimientoHistorial(actividad, this.meses);
            if (venceEn && venceEn <= ahora) await this.mensajes.retirarHistorial(actividad.id);
          }
        });
        this.cursor = ids.at(-1);
        if (ids.length < 100) {
          this.cursor = undefined;
          break;
        }
      }
    } catch (error) {
      this.logger.error(
        { evento: 'chat_actividad_retencion_error', codigo: (error as { code?: string })?.code },
        'No se pudo completar la retención del chat grupal. Se reintentará en la próxima pasada.',
      );
    } finally {
      this.ejecutando = false;
    }
  }
  iniciar(): () => void {
    const temporizador = setInterval(() => void this.ejecutar(), 60 * 60 * 1000);
    temporizador.unref();
    void this.ejecutar();
    return () => clearInterval(temporizador);
  }
}
