import type { Ejecutor } from '../../infra/postgres';

/** Glosario y CU41 RN3: la actividad Iniciada se archiva al cumplirse 14 días desde su fecha y hora de inicio. */
export const DIAS_HASTA_ARCHIVAR = 14;

/**
 * CU41 – SQL de las tareas de inicio y de archivado.
 * Cada cambio de estado es un UPDATE condicional: si otro caso de uso o una ejecución superpuesta ya
 * la cambió, no afecta ninguna fila (E1, E2, RN4 y RN6).
 */
export class EstadosActividadesRepositorio {
  constructor(private readonly db: Ejecutor) {}

  /** CU41 pasos 2 y RN5: todas las Programadas con la fecha y hora de inicio cumplida, sin importar hace cuánto. */
  async buscarParaIniciar(ahora: Date): Promise<string[]> {
    const resultado = await this.db.query<{ id: string }>(
      `SELECT id FROM actividad
       WHERE estado = 'programada' AND fecha_hora_inicio <= $1
       ORDER BY fecha_hora_inicio`,
      [ahora],
    );
    return resultado.rows.map((fila) => fila.id);
  }

  /** CU41 paso 6 y RN5: todas las Iniciadas que cumplieron 14 días o más desde su inicio. */
  async buscarParaArchivar(ahora: Date): Promise<string[]> {
    const resultado = await this.db.query<{ id: string }>(
      `SELECT id FROM actividad
       WHERE estado = 'iniciada' AND fecha_hora_inicio <= $1::timestamptz - make_interval(days => $2)
       ORDER BY fecha_hora_inicio`,
      [ahora, DIAS_HASTA_ARCHIVAR],
    );
    return resultado.rows.map((fila) => fila.id);
  }

  /** CU41 paso 3: pasa a Iniciada solo si sigue Programada y ya llegó su inicio. Devuelve false si no la cambió (E1, E2). */
  async iniciar(actividadId: string, ahora: Date): Promise<boolean> {
    const resultado = await this.db.query(
      `UPDATE actividad SET estado = 'iniciada'
       WHERE id = $1 AND estado = 'programada' AND fecha_hora_inicio <= $2
       RETURNING id`,
      [actividadId, ahora],
    );
    return resultado.rowCount === 1;
  }

  /**
   * CU41 paso 7 y CU32 A1: pasa a Archivada solo si sigue Iniciada y cumplió el plazo.
   * Devuelve el nombre de la actividad, o null si no la cambió (E1, E2).
   */
  async archivar(actividadId: string, ahora: Date): Promise<string | null> {
    const resultado = await this.db.query<{ nombre: string }>(
      `UPDATE actividad SET estado = 'archivada', fecha_archivado = $2
       WHERE id = $1 AND estado = 'iniciada' AND fecha_hora_inicio <= $2::timestamptz - make_interval(days => $3)
       RETURNING nombre`,
      [actividadId, ahora, DIAS_HASTA_ARCHIVAR],
    );
    return resultado.rows[0]?.nombre ?? null;
  }

  /** CU41 paso 7, CU17 RN4 y CU18 RN9: al archivarse vencen las invitaciones que seguían pendientes. */
  async vencerInvitacionesPendientes(actividadId: string): Promise<void> {
    await this.db.query(`UPDATE invitacion SET estado = 'vencida' WHERE actividad_id = $1 AND estado = 'pendiente'`, [
      actividadId,
    ]);
  }

  /** CU41 paso 7: a quiénes se notifica el archivado. Organizador incluido (CU10 paso 10); los invitados externos no tienen cuenta. */
  async buscarParticipantes(actividadId: string): Promise<string[]> {
    const resultado = await this.db.query<{ usuario_id: string }>(
      `SELECT usuario_id FROM participacion
       WHERE actividad_id = $1 AND usuario_id IS NOT NULL AND fecha_salida IS NULL
       ORDER BY fecha_union`,
      [actividadId],
    );
    return resultado.rows.map((fila) => fila.usuario_id);
  }
}
