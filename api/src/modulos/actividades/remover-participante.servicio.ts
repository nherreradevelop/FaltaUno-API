import { AppError, errores } from '../../comun/errores';
import type { Logger } from '../../infra/logger';
import type { MotivoSinRemocion } from './actividad.entidad';
import type { DatosRemoverParticipante, RemocionDto } from './actividades.dto';
import type { EventosDeActividades } from './actividades.eventos';
import type { ActividadesRepositorio } from './actividades.repositorio';
import type { GastosRepositorio } from '../gastos/gastos.repositorio';
import type { RepartoRepositorio } from '../gastos/reparto.repositorio';
import { actividadNoDisponible } from './actividades.servicio';
import type { EstadosActividadesServicio } from '../estados-actividades/estados-actividades.servicio';

/** Solo lo que usa este servicio: permite probarlo con dobles en memoria. */
export interface DependenciasRemoverParticipante {
  transaccion: <T>(
    operacion: (
      repositorio: Pick<ActividadesRepositorio, 'bloquearParaRemocion' | 'registrarSalida'>,
      gastos: Pick<GastosRepositorio, 'calcularBalancesSiSale'>,
      reparto: Pick<RepartoRepositorio, 'gastosPagadosPor' | 'quitarDeGastosParaTodos' | 'recalcular'>,
    ) => Promise<T>,
  ) => Promise<T>;
  eventos: Pick<EventosDeActividades, 'participanteRemovido' | 'gastosRecalculados'>;
  logger: Pick<Logger, 'error'>;
  /** CU41 a demanda: si se rechaza porque la actividad ya empezó, se la pasa a Iniciada sin esperar a la tarea. */
  estados: Pick<EstadosActividadesServicio, 'iniciarSiCorresponde'>;
  ahora?: () => Date;
}

/** Código y mensaje al usuario de cada motivo de rechazo (CU31 paso 5). */
const RECHAZOS: Record<
  MotivoSinRemocion,
  { error: (codigo: string, mensaje: string) => AppError; codigo: string; mensaje: string }
> = {
  // RN1 / RNF-24: el backend lo verifica aunque la opción no se muestre
  noEsOrganizador: {
    error: errores.prohibido,
    codigo: 'SOLO_ORGANIZADOR',
    mensaje: 'Solo el organizador puede remover participantes.',
  },
  yaNoAdmiteCambios: {
    error: errores.conflicto,
    codigo: 'ACTIVIDAD_NO_ADMITE_CAMBIOS',
    mensaje: 'Ya no es posible remover participantes de esta actividad.',
  }, // E2
  esElOrganizador: {
    error: errores.conflicto,
    codigo: 'NO_SE_PUEDE_REMOVER_ORGANIZADOR',
    mensaje: 'No podés removerte de tu propia actividad.',
  }, // E3
  yaNoParticipa: {
    error: errores.conflicto,
    codigo: 'PARTICIPANTE_NO_ENCONTRADO',
    mensaje: 'Esta persona ya no forma parte de la actividad.',
  }, // E1
};

/** Lo que devuelve la transacción: la respuesta y lo que necesita el aviso posterior. */
interface RemocionRegistrada {
  dto: RemocionDto;
  nombreActividad: string;
  cuposLiberados: number;
}

/**
 * CU31 – Remover a un participante.
 * Va aparte de ActividadesServicio (CU08 y CU09) porque necesita transacción y eventos de dominio, igual que el CU11.
 */
export class RemoverParticipanteServicio {
  constructor(private readonly dependencias: DependenciasRemoverParticipante) {}

  /**
   * CU31 FP pasos 5 a 9. La sesión ya la validó requiereSesion (precondición 1).
   * El aviso al removido (paso 8) sale por el evento, después del commit: si falla, la remoción se conserva (ER2).
   */
  async remover(
    organizadorId: string,
    actividadId: string,
    usuarioIdARemover: string,
    datos: DatosRemoverParticipante,
  ): Promise<RemocionDto> {
    const remocion = await this.registrarOIniciar(organizadorId, actividadId, usuarioIdARemover, datos.motivo);

    this.dependencias.eventos.participanteRemovido.notificar({
      actividadId,
      nombreActividad: remocion.nombreActividad,
      usuarioId: usuarioIdARemover,
      motivo: datos.motivo,
      cuposLiberados: remocion.cuposLiberados,
    });
    this.dependencias.eventos.gastosRecalculados.notificar({ actividadId });
    return remocion.dto;
  }

  /**
   * Si se rechaza porque la actividad ya no admite cambios (E2), puede ser que ya empezó y la tarea del CU41 todavía
   * no la pasó a Iniciada: se intenta ahora y se devuelve el mismo rechazo. Va fuera de la transacción, como en el CU11.
   */
  private async registrarOIniciar(
    organizadorId: string,
    actividadId: string,
    usuarioIdARemover: string,
    motivoDeSalida: string | null,
  ): Promise<RemocionRegistrada> {
    try {
      return await this.registrar(organizadorId, actividadId, usuarioIdARemover, motivoDeSalida);
    } catch (error) {
      const yaNoAdmite = error instanceof AppError && error.codigo === RECHAZOS.yaNoAdmiteCambios.codigo;
      if (yaNoAdmite) {
        await this.dependencias.estados.iniciarSiCorresponde(actividadId);
      }
      throw error;
    }
  }

  /** FP pasos 5 y 6 en una sola transacción, con la actividad bloqueada (RNF-14). */
  private async registrar(
    organizadorId: string,
    actividadId: string,
    usuarioIdARemover: string,
    motivoDeSalida: string | null,
  ): Promise<RemocionRegistrada> {
    try {
      return await this.dependencias.transaccion(async (repositorio, gastos, reparto) => {
        const encontrada = await repositorio.bloquearParaRemocion(actividadId, usuarioIdARemover);
        if (encontrada === null) {
          throw actividadNoDisponible();
        }
        const { actividad, removido } = encontrada;

        const rechazoPor = actividad.motivoSinRemocion(organizadorId, removido, this.ahora());
        if (rechazoPor !== null) {
          throw rechazo(rechazoPor);
        }

        // La actividad está bloqueada, así que la participación no puede desaparecer entre la consulta y la baja
        const { participacionId } = removido;
        if (participacionId === null) {
          throw rechazo('yaNoParticipa');
        }
        // E4 / RN10: la misma condición que para salir antes de empezar (CU12 RN7)
        const pagoGastos = (await reparto.gastosPagadosPor(actividadId, participacionId)).length > 0;
        const balances = await gastos.calcularBalancesSiSale(actividadId, participacionId);
        const tieneSaldos = balances.some((balance) => [balance.deudorId, balance.acreedorId].includes(participacionId));
        if (pagoGastos || tieneSaldos) {
          throw errores.conflicto(
            'PARTICIPANTE_CON_GASTOS',
            'Esta persona tiene gastos o saldos sin resolver. Cuando los resuelvan, vas a poder removerla.',
          );
        }

        await reparto.quitarDeGastosParaTodos(actividadId, participacionId);
        if (!(await repositorio.registrarSalida(participacionId, motivoDeSalida))) {
          throw rechazo('yaNoParticipa');
        }
        await reparto.recalcular(actividadId, participacionId, 'remocion'); // RN9
        // Pendiente: CU16 – el acceso al chat sale de la participación vigente (fecha_salida IS NULL): al salir, deja de tenerlo (RN5)
        // Pendiente: CU22 – retirar su punto de partida del trayecto estimado (paso 7, flujo A5)

        const cuposLiberados = 1 + removido.cantidadInvitados; // RN4: el participante y cada invitado externo
        const cuposOcupados = actividad.cuposOcupados - cuposLiberados;
        const dto: RemocionDto = {
          actividadId,
          cupoMaximo: actividad.cupoMaximo,
          cuposOcupados,
          cuposLibres: actividad.cupoMaximo - cuposOcupados,
        };
        return { dto, nombreActividad: actividad.nombre, cuposLiberados };
      });
    } catch (error) {
      if (!(error instanceof AppError)) {
        // ER1: la transacción se revirtió, el participante y sus invitados siguen en la actividad. El organizador puede reintentar
        this.dependencias.logger.error(
          { evento: 'cu31_remocion_fallida', err: error, actividadId, usuarioIdARemover },
          'No se pudo remover al participante de la actividad',
        );
      }
      throw error;
    }
  }

  private ahora(): Date {
    return this.dependencias.ahora?.() ?? new Date();
  }
}

function rechazo(motivo: MotivoSinRemocion): AppError {
  const { error, codigo, mensaje } = RECHAZOS[motivo];
  return error(codigo, mensaje);
}
