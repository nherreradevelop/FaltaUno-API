import { AppError, errores } from '../../comun/errores';
import type { Logger } from '../../infra/logger';
import type { GastosRepositorio } from '../gastos/gastos.repositorio';
import type { RepartoRepositorio } from '../gastos/reparto.repositorio';
import type { EstadosActividadesServicio } from '../estados-actividades/estados-actividades.servicio';
import type { MotivoSinSalida } from './actividad.entidad';
import type { EventosDeActividades } from './actividades.eventos';
import type { ActividadesRepositorio, ActividadParaRemocion } from './actividades.repositorio';
import { actividadNoDisponible } from './actividades.servicio';
import type { DatosResolverGasto, ResultadoDeSalida, SaldoPendiente, SalidaDto } from './salir-actividad.dto';

/** Repositorios de una misma transacción. */
export interface RepositoriosDeSalida {
  actividades: Pick<ActividadesRepositorio, 'bloquearParaRemocion' | 'registrarSalida'>;
  gastos: Pick<GastosRepositorio, 'personas' | 'calcularBalancesSiSale' | 'detalle' | 'eliminar' | 'auditar'>;
  reparto: Pick<
    RepartoRepositorio,
    'gastosPagadosPor' | 'cambiosSiSale' | 'traspasar' | 'quitarDeGastosParaTodos' | 'recalcular' | 'recalcularBalances'
  >;
}

export interface DependenciasSalirActividad {
  transaccion: <T>(operacion: (repositorios: RepositoriosDeSalida) => Promise<T>) => Promise<T>;
  eventos: Pick<EventosDeActividades, 'participanteAbandono' | 'gastosRecalculados'>;
  estados: Pick<EstadosActividadesServicio, 'iniciarSiCorresponde'>;
  logger: Pick<Logger, 'error'>;
  ahora?: () => Date;
}

const RECHAZOS: Record<MotivoSinSalida, { codigo: string; mensaje: string }> = {
  yaNoAdmiteCambios: { codigo: 'ACTIVIDAD_NO_ADMITE_CAMBIOS', mensaje: 'Ya no es posible salir de esta actividad.' }, // E1
  esElOrganizador: { codigo: 'ORGANIZADOR_NO_PUEDE_SALIR', mensaje: 'Organizás esta actividad: no podés salir de ella.' }, // RN2
  yaNoParticipa: { codigo: 'NO_PARTICIPA', mensaje: 'Ya no formás parte de esta actividad.' },
};

interface Situacion {
  encontrada: ActividadParaRemocion;
  participacionId: string;
  salida: SalidaDto;
}

/** CU12 V2 – Abandonar una actividad: antes de empezar se recalculan los gastos; ya empezada, hace falta balance cero. */
export class SalirActividadServicio {
  constructor(private readonly dependencias: DependenciasSalirActividad) {}

  /** Paso 3: qué falta resolver, o cómo quedan los gastos si sale. No cambia nada. */
  async consultar(usuarioId: string, actividadId: string): Promise<SalidaDto> {
    // Una actividad que ya empezó se evalúa con las reglas de Iniciada, aunque no haya corrido la tarea del CU41
    await this.dependencias.estados.iniciarSiCorresponde(actividadId);
    return this.dependencias.transaccion(async (repositorios) => {
      return (await this.analizar(repositorios, usuarioId, actividadId)).salida;
    });
  }

  /** A2: resuelve un gasto que pagó y devuelve la situación actualizada. */
  async resolverGasto(usuarioId: string, actividadId: string, gastoId: string, datos: DatosResolverGasto): Promise<SalidaDto> {
    const salida = await this.dependencias.transaccion(async (repositorios) => {
      const { participacionId, salida } = await this.analizar(repositorios, usuarioId, actividadId);
      const gasto = salida.gastosPorResolver.find((pendiente) => pendiente.id === gastoId);
      if (!gasto) throw errores.conflicto('GASTO_NO_DISPONIBLE', 'Este gasto ya no está pendiente. Volvé a revisar tu salida.');
      if (gasto.version !== datos.version)
        throw errores.conflicto('GASTO_MODIFICADO', 'Este gasto cambió desde que lo abriste. Revisalo antes de continuar.');

      if (datos.accion === 'eliminar') await repositorios.gastos.eliminar(gastoId);
      else await this.traspasar(repositorios, actividadId, participacionId, gastoId, gasto.hayOtrosEnElReparto, datos);

      await repositorios.reparto.recalcularBalances(actividadId);
      await repositorios.gastos.auditar({
        accion: datos.accion === 'eliminar' ? 'eliminar' : 'traspasar',
        actividadId,
        gastoId,
        usuarioId,
        fecha: this.ahora().toISOString(),
        resultado: 'confirmada',
      });
      return (await this.analizar(repositorios, usuarioId, actividadId)).salida;
    });
    this.dependencias.eventos.gastosRecalculados.notificar({ actividadId });
    return salida;
  }

  /** Pasos 5 a 11: vuelve a verificar todo con la actividad bloqueada y confirma la baja y los gastos juntos (RN10). */
  async salir(usuarioId: string, actividadId: string): Promise<ResultadoDeSalida> {
    await this.dependencias.estados.iniciarSiCorresponde(actividadId);
    const { dto, organizadorId } = await this.registrar(usuarioId, actividadId);
    this.dependencias.eventos.participanteAbandono.notificar({ actividadId, usuarioId, organizadorId });
    this.dependencias.eventos.gastosRecalculados.notificar({ actividadId });
    return dto;
  }

  private async registrar(usuarioId: string, actividadId: string) {
    try {
      return await this.dependencias.transaccion(async (repositorios) => {
        const { encontrada, participacionId, salida } = await this.analizar(repositorios, usuarioId, actividadId);
        if (!salida.puedeSalir)
          throw errores.conflicto(
            'SALIDA_CON_PENDIENTES',
            'Todavía no podés salir: te quedan gastos o saldos por resolver en esta actividad.',
          );
        const { actividad, removido } = encontrada;
        const antesDeEmpezar = actividad.estado === 'programada';
        // RN9: antes de empezar deja el reparto; ya empezada, su parte queda fija y no se recalcula
        if (antesDeEmpezar) await repositorios.reparto.quitarDeGastosParaTodos(actividadId, participacionId);
        if (!(await repositorios.actividades.registrarSalida(participacionId, null))) throw rechazo('yaNoParticipa');
        if (antesDeEmpezar) await repositorios.reparto.recalcular(actividadId, participacionId, 'salida');
        // Pendiente: CU22 – retirar su punto de partida del trayecto estimado (paso 8, flujo A5)

        const cuposOcupados = actividad.cuposOcupados - 1 - removido.cantidadInvitados; // RN3 y RN4
        const dto: ResultadoDeSalida = {
          actividadId,
          cupoMaximo: actividad.cupoMaximo,
          cuposOcupados,
          cuposLibres: actividad.cupoMaximo - cuposOcupados,
        };
        return { dto, organizadorId: actividad.organizadorId };
      });
    } catch (error) {
      if (!(error instanceof AppError)) {
        // ER1: la transacción se revirtió, así que sigue participando y puede reintentar
        this.dependencias.logger.error(
          { evento: 'cu12_salida_fallida', err: error, actividadId, usuarioId },
          'No se pudo registrar la salida de la actividad',
        );
      }
      throw error;
    }
  }

  private async analizar(repositorios: RepositoriosDeSalida, usuarioId: string, actividadId: string): Promise<Situacion> {
    const encontrada = await repositorios.actividades.bloquearParaRemocion(actividadId, usuarioId);
    if (encontrada === null) throw actividadNoDisponible();
    const { actividad, removido } = encontrada;
    const motivo = actividad.motivoSinSalida(removido);
    if (motivo !== null) throw rechazo(motivo);

    const participacionId = removido.participacionId!;
    const antesDeEmpezar = actividad.estado === 'programada';
    const personas = await repositorios.gastos.personas(actividadId);
    const gastosPorResolver = antesDeEmpezar ? await repositorios.reparto.gastosPagadosPor(actividadId, participacionId) : [];
    const saldos = await this.saldosPendientes(repositorios, actividadId, participacionId, antesDeEmpezar);
    const puedeSalir = gastosPorResolver.length === 0 && saldos.length === 0;
    return {
      encontrada,
      participacionId,
      salida: {
        estado: antesDeEmpezar ? 'programada' : 'iniciada',
        puedeSalir,
        gastosPorResolver,
        // Mientras haya gastos por resolver, los saldos todavía van a cambiar: se muestran después
        saldos: gastosPorResolver.length > 0 ? [] : saldos,
        recalculo:
          antesDeEmpezar && puedeSalir ? await repositorios.reparto.cambiosSiSale(actividadId, personas, participacionId) : [],
        personasQueQuedan: personas.filter((persona) => persona.participacionId !== participacionId).length,
      },
    };
  }

  /** RN7 y RN8: con cada persona por separado; no alcanza con que el total dé cero. */
  private async saldosPendientes(
    { gastos }: RepositoriosDeSalida,
    actividadId: string,
    participacionId: string,
    antesDeEmpezar: boolean,
  ): Promise<SaldoPendiente[]> {
    const balances = await gastos.calcularBalancesSiSale(actividadId, antesDeEmpezar ? participacionId : null);
    return balances
      .filter((balance) => [balance.deudorId, balance.acreedorId].includes(participacionId))
      .map((balance) => {
        const debe = balance.deudorId === participacionId;
        return {
          participacionId: debe ? balance.acreedorId : balance.deudorId,
          montoCentesimos: balance.montoCentesimos,
          debe,
        };
      });
  }

  private async traspasar(
    { gastos, reparto }: RepositoriosDeSalida,
    actividadId: string,
    quienSaleId: string,
    gastoId: string,
    hayOtrosEnElReparto: boolean,
    datos: Extract<DatosResolverGasto, { accion: 'devuelto' }>,
  ): Promise<void> {
    const personas = await gastos.personas(actividadId);
    const esOtroParticipante = personas.some(
      (persona) =>
        persona.participacionId === datos.participacionId &&
        persona.participacionId !== quienSaleId &&
        persona.invitadoId === null &&
        persona.usuarioId !== null,
    );
    if (!esOtroParticipante) throw errores.validacion({ participacionId: 'Elegí quién te devolvió la plata.' });
    if (!hayOtrosEnElReparto)
      throw errores.conflicto('GASTO_SOLO_PROPIO', 'Este gasto es solo tuyo y de tus invitados: eliminalo para poder salir.');
    await reparto.traspasar(actividadId, gastoId, datos.participacionId, quienSaleId);
  }

  private ahora(): Date {
    return this.dependencias.ahora?.() ?? new Date();
  }
}

function rechazo(motivo: MotivoSinSalida): AppError {
  const { codigo, mensaje } = RECHAZOS[motivo];
  return errores.conflicto(codigo, mensaje);
}
