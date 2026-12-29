import type { Pool } from 'pg';
import { errores } from '../../comun/errores';
import { enTransaccion } from '../../infra/postgres';
import type { PeriodoHistorialChat } from './chat-actividad.politica';

export interface AccesoChat extends PeriodoHistorialChat {
  nombre: string;
}
export interface AccesoChatRepositorio {
  autorizar<T>(actividadId: string, usuarioId: string, operacion: (acceso: AccesoChat) => Promise<T>): Promise<T>;
  destinatarios(actividadId: string): Promise<string[]>;
}

/** RN1, E2: PostgreSQL es la única fuente de membresía, incluyendo el histórico de CU31. */
export class AccesoChatPostgres implements AccesoChatRepositorio {
  constructor(private readonly db: Pool) {}
  async autorizar<T>(actividadId: string, usuarioId: string, operacion: (acceso: AccesoChat) => Promise<T>): Promise<T> {
    return enTransaccion(this.db, async (cliente) => {
      // Mantiene estable el estado y la membresía mientras se lee/persiste en MongoDB.
      // Mismo orden de bloqueo que CU31: actividad antes que participación.
      const actividad = await cliente.query<AccesoChat & { organizador_id: string | null }>(
        `SELECT estado, nombre, organizador_id, fecha_archivado AS "fechaArchivado",
          fecha_cancelacion AS "fechaCancelacion" FROM actividad WHERE id = $1 FOR SHARE`,
        [actividadId],
      );
      const acceso = actividad.rows[0];
      if (!acceso) throw errores.noEncontrado('ACTIVIDAD_NO_ENCONTRADA', 'La actividad no está disponible.');
      if (acceso.organizador_id !== usuarioId) {
        const participante = await cliente.query(
          'SELECT id FROM participacion WHERE actividad_id = $1 AND usuario_id = $2 AND fecha_salida IS NULL FOR SHARE',
          [actividadId, usuarioId],
        );
        if (!participante.rows.length) throw errores.prohibido('SIN_ACCESO_CHAT', 'Ya no tenés acceso al chat de la actividad.');
      }
      return operacion(acceso);
    });
  }
  async destinatarios(actividadId: string): Promise<string[]> {
    const resultado = await this.db.query<{ id: string }>(
      `SELECT u.id FROM usuario u WHERE u.estado = 'activo' AND
       (EXISTS (SELECT 1 FROM actividad a WHERE a.id = $1 AND a.organizador_id = u.id)
        OR EXISTS (SELECT 1 FROM participacion p WHERE p.actividad_id = $1 AND p.usuario_id = u.id AND p.fecha_salida IS NULL))`,
      [actividadId],
    );
    return resultado.rows.map((fila) => fila.id);
  }
}
