import { errores } from '../../comun/errores';
import { Actividad } from '../actividades/actividad.entidad';
import { esquemaCursorGasto, type BalanceDto, type OpcionesGasto } from './gastos.dto';
import type { MovimientoDto, MovimientosRepositorio } from './movimientos.repositorio';
import { motivoSinGastos, motivoSinPagos } from './plazo-de-gastos';

/** Personas, permisos y avisos de la pantalla de gastos. puedeEscribir y motivo son los de los gastos. */
export interface OpcionesFinanzas extends OpcionesGasto {
  puedePagar: boolean;
  motivoPagos: string | null;
  estado: string;
  /** CU34 paso 6: solo con la actividad Iniciada. */
  fechaLimite: string | null;
  historialVencido: boolean;
  historialHasta: string | null;
}
/** invitados: nombres de los invitados externos del deudor incluidos en esa deuda. */
export interface BalanceConInvitados extends BalanceDto {
  invitados: string[];
}
export interface FinanzasDto {
  movimientos: MovimientoDto[];
  siguienteCursor: string | null;
  totalGastadoCentesimos: number;
  miParteCentesimos: number;
  balances: BalanceConInvitados[];
  opciones: OpcionesFinanzas;
}

export interface DependenciasMovimientos {
  transaccion: <T>(operacion: (repo: MovimientosRepositorio) => Promise<T>) => Promise<T>;
  ahora?: () => Date;
}

/** CU34 – Ver gastos y balances: todo lo que muestra la pantalla, leído en la misma transacción. */
export class MovimientosServicio {
  constructor(private readonly dependencias: DependenciasMovimientos) {}

  async ver(usuarioId: string, actividadId: string, cursor?: string): Promise<FinanzasDto> {
    const pagina = leerCursor(cursor);
    const ahora = this.dependencias.ahora?.() ?? new Date();
    return this.dependencias.transaccion(async (repo) => {
      const actividad = await repo.gastos.actividad(actividadId, usuarioId, false);
      if (!actividad) throw errores.noEncontrado('ACTIVIDAD_NO_DISPONIBLE', 'La actividad no está disponible.');
      if (!actividad.participacion_id)
        throw errores.prohibido('GASTOS_SIN_PERMISO', 'Tenés que participar en la actividad para acceder a sus gastos.');
      const participacionId = actividad.participacion_id;
      const retencion = await repo.pagos.retencion(actividadId);
      const lista = await repo.listar(actividadId, participacionId, !retencion.vencido, pagina);
      const totales = await repo.totales(actividadId, participacionId);
      const motivo = motivoSinGastos(actividad, ahora);
      const motivoPagos = motivoSinPagos(actividad, ahora);
      return {
        ...lista,
        totalGastadoCentesimos: totales.gastado,
        miParteCentesimos: totales.miParte,
        balances: await this.balances(repo, actividadId),
        opciones: {
          personas: await repo.gastos.personas(actividadId),
          personasQueSalieron: await repo.gastos.personasQueSalieron(actividadId),
          participacionActualId: participacionId,
          comprobanteObligatorio: actividad.comprobante_obligatorio,
          puedeEscribir: motivo === null,
          motivo,
          puedePagar: motivoPagos === null,
          motivoPagos,
          estado: actividad.estado,
          fechaLimite:
            actividad.estado === 'iniciada' ? Actividad.calcularFechaLimiteGastos(actividad.inicio).toISOString() : null,
          historialVencido: retencion.vencido,
          historialHasta: retencion.hasta?.toISOString() ?? null,
        },
      };
    });
  }

  private async balances(repo: MovimientosRepositorio, actividadId: string): Promise<BalanceConInvitados[]> {
    const balances = await repo.gastos.balances(actividadId);
    const incluidos = await repo.invitadosEnDeudas(actividadId);
    return balances.map((balance) => ({
      ...balance,
      invitados: incluidos
        .filter(({ deudorId, acreedorId }) => deudorId === balance.deudorId && acreedorId === balance.acreedorId)
        .map(({ nombre }) => nombre),
    }));
  }
}

function leerCursor(cursor?: string) {
  if (!cursor) return undefined;
  try {
    return esquemaCursorGasto.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString()));
  } catch {
    throw errores.validacion({ cursor: 'La página solicitada no es válida.' });
  }
}
