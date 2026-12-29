import type { Ejecutor } from '../../infra/postgres';
import type { TipoComprobante } from './comprobante.entidad';

/** A qué está adjunto un comprobante y quién lo subió: con eso se decide quién puede usarlo o verlo. */
export interface UsoDeComprobante {
  participacionId: string;
  gastoId: string | null;
  pago: { id: string; pagadorId: string; receptorId: string } | null;
}

export class ComprobantesRepositorio {
  constructor(private readonly db: Ejecutor) {}

  async guardar(actividadId: string, participacionId: string, tipo: TipoComprobante, contenido: Buffer): Promise<string> {
    const r = await this.db.query<{ id: string }>(
      'INSERT INTO comprobante(actividad_id, participacion_id, tipo, contenido) VALUES($1,$2,$3,$4) RETURNING id',
      [actividadId, participacionId, tipo, contenido],
    );
    return r.rows[0].id;
  }

  /** Borra lo que esta persona subió hace más de un día y nunca quedó en un gasto o pago. */
  async borrarSinUso(participacionId: string): Promise<void> {
    await this.db.query(
      `DELETE FROM comprobante c WHERE c.participacion_id = $1 AND c.fecha < now() - interval '1 day'
         AND NOT EXISTS (SELECT 1 FROM gasto g WHERE g.comprobante_id = c.id)
         AND NOT EXISTS (SELECT 1 FROM pago p WHERE p.comprobante_id = c.id)`,
      [participacionId],
    );
  }

  async uso(actividadId: string, comprobanteId: string): Promise<UsoDeComprobante | null> {
    const r = await this.db.query<{
      participacion_id: string;
      gasto_id: string | null;
      pago_id: string | null;
      pagador_id: string | null;
      receptor_id: string | null;
    }>(
      `SELECT c.participacion_id, g.id AS gasto_id, p.id AS pago_id, p.pagador_id, p.receptor_id
       FROM comprobante c
       LEFT JOIN gasto g ON g.comprobante_id = c.id AND g.fecha_eliminacion IS NULL
       LEFT JOIN pago p ON p.comprobante_id = c.id AND p.fecha_eliminacion IS NULL
       WHERE c.actividad_id = $1 AND c.id = $2`,
      [actividadId, comprobanteId],
    );
    const fila = r.rows[0];
    if (!fila) return null;
    return {
      participacionId: fila.participacion_id,
      gastoId: fila.gasto_id,
      pago: fila.pago_id ? { id: fila.pago_id, pagadorId: fila.pagador_id!, receptorId: fila.receptor_id! } : null,
    };
  }

  async contenido(comprobanteId: string): Promise<{ tipo: TipoComprobante; contenido: Buffer }> {
    const r = await this.db.query<{ tipo: TipoComprobante; contenido: Buffer }>(
      'SELECT tipo, contenido FROM comprobante WHERE id = $1',
      [comprobanteId],
    );
    return r.rows[0];
  }
}
