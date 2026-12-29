import { AppError, errores } from '../../comun/errores';
import type { GastosRepositorio } from '../gastos/gastos.repositorio';
import { tipoDeComprobante } from './comprobante.entidad';
import type { ComprobantesRepositorio, UsoDeComprobante } from './comprobantes.repositorio';

export interface DependenciasComprobantes {
  comprobantes: Pick<ComprobantesRepositorio, 'guardar' | 'borrarSinUso' | 'uso' | 'contenido'>;
  gastos: Pick<GastosRepositorio, 'actividad'>;
}

/** CU23 RN11 y CU26 RN8: se sube antes de guardar el gasto o pago, que después lo toma por su id. */
export class ComprobantesServicio {
  constructor(private readonly dependencias: DependenciasComprobantes) {}

  async subir(usuarioId: string, actividadId: string, contenido: Buffer): Promise<{ id: string; tipo: string }> {
    const participacionId = await this.participacion(usuarioId, actividadId);
    const tipo = tipoDeComprobante(contenido);
    await this.dependencias.comprobantes.borrarSinUso(participacionId);
    return { id: await this.dependencias.comprobantes.guardar(actividadId, participacionId, tipo, contenido), tipo };
  }

  /** RNF-24: el de un gasto lo ven los participantes; el de un pago, solo sus dos partes (CU34 RN7). */
  async ver(usuarioId: string, actividadId: string, comprobanteId: string) {
    const participacionId = await this.participacion(usuarioId, actividadId);
    const uso = await this.dependencias.comprobantes.uso(actividadId, comprobanteId);
    if (!uso || !puedeVer(uso, participacionId))
      throw errores.noEncontrado('COMPROBANTE_NO_DISPONIBLE', 'Este comprobante no está disponible.');
    return this.dependencias.comprobantes.contenido(comprobanteId);
  }

  private async participacion(usuarioId: string, actividadId: string): Promise<string> {
    const actividad = await this.dependencias.gastos.actividad(actividadId, usuarioId, false);
    if (!actividad) throw errores.noEncontrado('ACTIVIDAD_NO_DISPONIBLE', 'La actividad no está disponible.');
    if (!actividad.participacion_id)
      throw errores.prohibido('GASTOS_SIN_PERMISO', 'Tenés que participar en la actividad para acceder a sus gastos.');
    return actividad.participacion_id;
  }
}

function puedeVer(uso: UsoDeComprobante, participacionId: string): boolean {
  if (uso.gastoId) return true;
  if (uso.pago) return [uso.pago.pagadorId, uso.pago.receptorId].includes(participacionId);
  return uso.participacionId === participacionId;
}

/** Lo que comparten gastos y pagos al guardar su comprobante, dentro de su transacción. */
export async function validarComprobante(
  repositorio: Pick<ComprobantesRepositorio, 'uso'>,
  datos: {
    actividadId: string;
    participacionId: string;
    /** Gasto o pago que se está guardando. */
    destinoId: string;
    comprobanteId: string | null;
    comprobanteAnteriorId: string | null;
    esNuevo: boolean;
    obligatorio: boolean;
  },
): Promise<void> {
  const { comprobanteId, comprobanteAnteriorId } = datos;
  if (comprobanteId === null) {
    // CU24 RN10: a los registros anteriores sin comprobante no se les pide; a los que tienen, no se les puede quitar
    const loExige = datos.obligatorio && (datos.esNuevo || comprobanteAnteriorId !== null);
    if (!loExige) return;
    const mensaje = 'Sumá el comprobante: el organizador lo pide en esta actividad.';
    throw new AppError(400, 'COMPROBANTE_OBLIGATORIO', mensaje, { comprobanteId: mensaje });
  }
  if (comprobanteId === comprobanteAnteriorId) return;
  const uso = await repositorio.uso(datos.actividadId, comprobanteId);
  const adjuntoA = uso?.gastoId ?? uso?.pago?.id ?? null;
  const esPropio = uso?.participacionId === datos.participacionId;
  if (!uso || !esPropio || (adjuntoA !== null && adjuntoA !== datos.destinoId))
    throw errores.validacion({ comprobanteId: 'Volvé a adjuntar el comprobante.' });
}
