import type { Ejecutor } from '../../infra/postgres';
import { PagosRepositorio } from '../pagos/pagos.repositorio';
import type { PagoDto } from '../pagos/pagos.dto';
import { aCentesimos } from './gasto.entidad';
import type { GastoDto } from './gastos.dto';
import { GastosRepositorio } from './gastos.repositorio';
import type { MotivoRecalculo } from './reparto.repositorio';

/** CU34 RN6: alguien se unió o salió y los gastos de todos se volvieron a dividir. */
export interface RecalculoDto {
  id: string;
  participacionId: string;
  motivo: MotivoRecalculo;
  gastosAfectados: number;
  fecha: string;
}
export type MovimientoDto =
  { tipo: 'gasto'; gasto: GastoDto } | { tipo: 'pago'; pago: PagoDto } | { tipo: 'recalculo'; recalculo: RecalculoDto };

interface FilaMovimiento {
  tipo: 'gasto' | 'pago' | 'recalculo';
  id: string;
  fecha: Date;
  fecha_cursor: string;
  participacion_id: string | null;
  motivo: MotivoRecalculo | null;
  gastos_afectados: number | null;
}
const TAMANO_PAGINA = 20;

/** CU34 paso 4: gastos, pagos propios y recálculos en una sola lista, del más reciente al más antiguo. */
export class MovimientosRepositorio {
  readonly pagos: PagosRepositorio;
  readonly gastos: GastosRepositorio;
  constructor(private readonly db: Ejecutor) {
    this.pagos = new PagosRepositorio(db);
    this.gastos = this.pagos.gastos;
  }

  async listar(
    actividadId: string,
    participacionId: string,
    incluirPagos: boolean,
    cursor?: { fecha: string; id: string },
  ): Promise<{ movimientos: MovimientoDto[]; siguienteCursor: string | null }> {
    const r = await this.db.query<FilaMovimiento>(
      `SELECT m.*, to_char(m.fecha AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS fecha_cursor FROM (
         SELECT 'gasto' AS tipo, id, fecha_registro AS fecha, NULL::uuid AS participacion_id, NULL AS motivo, NULL::int AS gastos_afectados
         FROM gasto WHERE actividad_id = $1 AND fecha_eliminacion IS NULL
         UNION ALL
         SELECT 'pago', id, fecha_registro, NULL, NULL, NULL
         FROM pago WHERE $3 AND actividad_id = $1 AND fecha_eliminacion IS NULL AND $2 IN (pagador_id, receptor_id)
         UNION ALL
         SELECT 'recalculo', id, fecha, participacion_id, motivo, gastos_afectados FROM recalculo_gastos WHERE actividad_id = $1
       ) m
       WHERE $4::timestamptz IS NULL OR (m.fecha, m.id) < ($4::timestamptz, $5::uuid)
       ORDER BY m.fecha DESC, m.id DESC LIMIT ${TAMANO_PAGINA + 1}`,
      [actividadId, participacionId, incluirPagos, cursor?.fecha ?? null, cursor?.id ?? null],
    );
    const pagina = r.rows.slice(0, TAMANO_PAGINA);
    const ultima = pagina.at(-1);
    const hayMas = r.rows.length > TAMANO_PAGINA;
    return {
      movimientos: await this.completar(pagina),
      siguienteCursor:
        hayMas && ultima
          ? Buffer.from(JSON.stringify({ fecha: ultima.fecha_cursor, id: ultima.id })).toString('base64url')
          : null,
    };
  }

  /** Suma de los gastos vigentes y de la parte de una persona con sus invitados. */
  async totales(actividadId: string, participacionId: string): Promise<{ gastado: number; miParte: number }> {
    const r = await this.db.query<{ gastado: string; mi_parte: string }>(
      `SELECT COALESCE(sum(g.monto), 0)::numeric(30,2)::text AS gastado,
        COALESCE(sum((SELECT sum(pg.monto) FROM parte_gasto pg WHERE pg.gasto_id = g.id AND pg.participacion_id = $2)), 0)::numeric(30,2)::text AS mi_parte
       FROM gasto g WHERE g.actividad_id = $1 AND g.fecha_eliminacion IS NULL`,
      [actividadId, participacionId],
    );
    return { gastado: aCentesimos(r.rows[0].gastado), miParte: aCentesimos(r.rows[0].mi_parte) };
  }

  /** CU26 RN7 y CU34 RN3: invitados externos de cada deudor con parte en los gastos que pagó cada acreedor. */
  async invitadosEnDeudas(actividadId: string): Promise<{ deudorId: string; acreedorId: string; nombre: string }[]> {
    const r = await this.db.query<{ deudorId: string; acreedorId: string; nombre: string }>(
      `SELECT DISTINCT pg.participacion_id AS "deudorId", g.pagado_por_id AS "acreedorId", i.id, i.nombre
       FROM parte_gasto pg
       JOIN gasto g ON g.id = pg.gasto_id
       JOIN invitado_externo i ON i.id = pg.invitado_externo_id
       WHERE g.actividad_id = $1 AND g.fecha_eliminacion IS NULL AND pg.participacion_id <> g.pagado_por_id
       ORDER BY i.nombre`,
      [actividadId],
    );
    return r.rows.map(({ deudorId, acreedorId, nombre }) => ({ deudorId, acreedorId, nombre }));
  }

  /** Trae los gastos y pagos de la página con una consulta por tipo y respeta el orden de la lista. */
  private async completar(filas: FilaMovimiento[]): Promise<MovimientoDto[]> {
    const idsDe = (tipo: FilaMovimiento['tipo']) => filas.filter((fila) => fila.tipo === tipo).map((fila) => fila.id);
    const gastos = new Map((await this.gastos.porIds(idsDe('gasto'))).map((gasto) => [gasto.id, gasto]));
    const pagos = new Map((await this.pagos.porIds(idsDe('pago'))).map((pago) => [pago.id, pago]));
    return filas.map((fila): MovimientoDto => {
      if (fila.tipo === 'gasto') return { tipo: 'gasto', gasto: gastos.get(fila.id)! };
      if (fila.tipo === 'pago') return { tipo: 'pago', pago: pagos.get(fila.id)! };
      return {
        tipo: 'recalculo',
        recalculo: {
          id: fila.id,
          participacionId: fila.participacion_id!,
          motivo: fila.motivo!,
          gastosAfectados: fila.gastos_afectados!,
          fecha: fila.fecha.toISOString(),
        },
      };
    });
  }
}
