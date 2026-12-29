import type { Ejecutor } from '../../infra/postgres';
import { BalancesRepositorio } from './balances.repositorio';
import { aCentesimos, aDecimal, Gasto, repartirEntreVigentes, type PersonaGasto } from './gasto.entidad';
import { GastosRepositorio } from './gastos.repositorio';

export type MotivoRecalculo = 'union' | 'salida' | 'remocion';

/** CU12 A2: un gasto vigente que figura como pagado por quien quiere salir. */
export interface GastoPagado {
  id: string;
  concepto: string;
  montoCentesimos: number;
  version: number;
  /** false: el reparto es solo de quien sale y sus invitados, así que nadie más puede tomarlo. */
  hayOtrosEnElReparto: boolean;
}

/** CU12 paso 4: cuánto pasa a pagar cada persona si alguien sale. */
export interface CambioDeParte {
  concepto: string;
  antesCentesimos: number;
  despuesCentesimos: number;
}

interface GastoParaTodos {
  id: string;
  concepto: string;
  montoCentesimos: number;
  /** Partes de quienes ya salieron: no se vuelven a dividir (CU23 RN9). */
  montoFijoCentesimos: number;
}

/**
 * CU23 RN8 a RN10: vuelve a dividir los gastos de "Todos los participantes" cuando cambia quiénes participan.
 * Lo comparten CU11, CU12 y CU31. Siempre corre dentro de su transacción, con la actividad ya bloqueada.
 */
export class RepartoRepositorio {
  constructor(private readonly db: Ejecutor) {}

  /** Gastos que se recalculan: entre todos y pagados por alguien que sigue participando (RN10). */
  private async gastosParaTodos(actividadId: string): Promise<GastoParaTodos[]> {
    const r = await this.db.query<{ id: string; concepto: string; monto: string; fijo: string }>(
      `SELECT g.id, g.concepto, g.monto::text,
        COALESCE((SELECT sum(pg.monto) FROM parte_gasto pg JOIN participacion p ON p.id = pg.participacion_id
                  WHERE pg.gasto_id = g.id AND p.fecha_salida IS NOT NULL), 0)::numeric(12,2)::text AS fijo
       FROM gasto g JOIN participacion pagador ON pagador.id = g.pagado_por_id
       WHERE g.actividad_id = $1 AND g.fecha_eliminacion IS NULL AND g.para_todos AND pagador.fecha_salida IS NULL
       ORDER BY g.fecha_registro, g.id`,
      [actividadId],
    );
    return r.rows.map((fila) => ({
      id: fila.id,
      concepto: fila.concepto,
      montoCentesimos: aCentesimos(fila.monto),
      montoFijoCentesimos: aCentesimos(fila.fijo),
    }));
  }

  /** Recalcula las partes y los balances, y deja el movimiento. Sin gastos para dividir no hace nada. */
  async recalcular(actividadId: string, participacionId: string, motivo: MotivoRecalculo): Promise<void> {
    const gastos = await this.gastosParaTodos(actividadId);
    if (gastos.length > 0) {
      const personas = await new GastosRepositorio(this.db).personas(actividadId);
      const partes = gastos.flatMap((gasto) =>
        repartirEntreVigentes(gasto.montoCentesimos, gasto.montoFijoCentesimos, personas).map((parte) => ({
          gasto_id: gasto.id,
          participacion_id: parte.participacionId,
          invitado_id: parte.personaId.startsWith('i:') ? parte.personaId.slice(2) : null,
          monto: aDecimal(parte.montoCentesimos),
        })),
      );
      const ids = gastos.map((gasto) => gasto.id);
      await this.db.query(
        `DELETE FROM parte_gasto pg USING participacion p
         WHERE pg.gasto_id = ANY($1::uuid[]) AND p.id = pg.participacion_id AND p.fecha_salida IS NULL`,
        [ids],
      );
      await this.db.query(
        `INSERT INTO parte_gasto(gasto_id, participacion_id, invitado_externo_id, monto)
         SELECT x.gasto_id, x.participacion_id, x.invitado_id, x.monto FROM jsonb_to_recordset($1::jsonb)
         AS x(gasto_id uuid, participacion_id uuid, invitado_id uuid, monto numeric)`,
        [JSON.stringify(partes)],
      );
      // Quien tenga el gasto abierto para editar se entera de que cambió (CU24 E4)
      await this.db.query('UPDATE gasto SET version = version + 1 WHERE id = ANY($1::uuid[])', [ids]);
      await this.db.query(
        'INSERT INTO recalculo_gastos(actividad_id, participacion_id, motivo, gastos_afectados) VALUES($1,$2,$3,$4)',
        [actividadId, participacionId, motivo, gastos.length],
      );
    }
    await this.recalcularBalances(actividadId);
  }

  async recalcularBalances(actividadId: string): Promise<void> {
    await new BalancesRepositorio(this.db).recalcular(actividadId);
  }

  /** CU12 y CU31 en estado Programada: sus partes de los gastos de todos no quedan fijas, se quitan antes de recalcular. */
  async quitarDeGastosParaTodos(actividadId: string, participacionId: string): Promise<void> {
    await this.db.query(
      `DELETE FROM parte_gasto pg USING gasto g
       WHERE g.id = pg.gasto_id AND g.actividad_id = $1 AND g.para_todos AND g.fecha_eliminacion IS NULL
         AND pg.participacion_id = $2`,
      [actividadId, participacionId],
    );
  }

  /** CU12 A2 / CU31 RN10: gastos vigentes pagados por el participante o por un invitado suyo. */
  async gastosPagadosPor(actividadId: string, participacionId: string): Promise<GastoPagado[]> {
    const r = await this.db.query<{ id: string; concepto: string; monto: string; version: number; hay_otros: boolean }>(
      `SELECT g.id, g.concepto, g.monto::text, g.version,
        EXISTS(SELECT 1 FROM parte_gasto pg JOIN participacion p ON p.id = pg.participacion_id
               WHERE pg.gasto_id = g.id AND pg.participacion_id <> $2 AND p.fecha_salida IS NULL) AS hay_otros
       FROM gasto g WHERE g.actividad_id = $1 AND g.pagado_por_id = $2 AND g.fecha_eliminacion IS NULL
       ORDER BY g.fecha_registro, g.id`,
      [actividadId, participacionId],
    );
    return r.rows.map((fila) => ({
      id: fila.id,
      concepto: fila.concepto,
      montoCentesimos: aCentesimos(fila.monto),
      version: fila.version,
      hayOtrosEnElReparto: fila.hay_otros,
    }));
  }

  /** CU12 paso 4: vista previa de lo que pagaría cada uno de los que quedan. */
  async cambiosSiSale(actividadId: string, personas: PersonaGasto[], participacionId: string): Promise<CambioDeParte[]> {
    const quedan = personas.filter((persona) => persona.participacionId !== participacionId).length;
    if (quedan === 0) return [];
    return (await this.gastosParaTodos(actividadId)).map((gasto) => {
      const aDividir = gasto.montoCentesimos - gasto.montoFijoCentesimos;
      return {
        concepto: gasto.concepto,
        antesCentesimos: Math.floor(aDividir / personas.length),
        despuesCentesimos: Math.floor(aDividir / quedan),
      };
    });
  }

  /** CU11 RN17: total que le tocaría a quien se una con esa cantidad de invitados. No revela el detalle de los gastos. */
  async parteSiSeUne(actividadId: string, invitados: number): Promise<number> {
    const cantidad = (await new GastosRepositorio(this.db).personas(actividadId)).length + 1 + invitados;
    const gastos = await this.gastosParaTodos(actividadId);
    return gastos.reduce(
      (total, gasto) => total + Math.floor((gasto.montoCentesimos - gasto.montoFijoCentesimos) / cantidad) * (1 + invitados),
      0,
    );
  }

  /**
   * CU12 A2: otro participante devolvió la plata y pasa a figurar como quien pagó.
   * Quien sale y sus invitados dejan el reparto; el monto se divide entre los demás.
   */
  async traspasar(actividadId: string, gastoId: string, nuevoPagadorId: string, quienSaleId: string): Promise<void> {
    const r = await this.db.query<{ monto: string; para_todos: boolean; partes: string[] }>(
      `SELECT g.monto::text, g.para_todos, ARRAY(SELECT CASE WHEN pg.invitado_externo_id IS NULL
          THEN 'p:' || pg.participacion_id ELSE 'i:' || pg.invitado_externo_id END FROM parte_gasto pg WHERE pg.gasto_id = g.id) AS partes
       FROM gasto g WHERE g.id = $1`,
      [gastoId],
    );
    const gasto = r.rows[0];
    const personas = (await new GastosRepositorio(this.db).personas(actividadId)).filter(
      (persona) => persona.participacionId !== quienSaleId && (gasto.para_todos || gasto.partes.includes(persona.id)),
    );
    const partes = new Gasto(aCentesimos(gasto.monto), personas).repartir();
    await this.db.query(
      'UPDATE gasto SET pagado_por_id = $2, pagado_por_invitado_id = NULL, version = version + 1 WHERE id = $1',
      [gastoId, nuevoPagadorId],
    );
    await new GastosRepositorio(this.db).reemplazarPartes(gastoId, partes);
  }
}
