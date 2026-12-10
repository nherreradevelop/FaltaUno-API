import type { Observable } from '../../comun/observable';
import type { Logger } from '../../infra/logger';
import type { ActividadArchivada } from '../actividades/actividades.eventos';
import type { EstadosActividadesRepositorio } from './estados-actividades.repositorio';

type Repositorio = Pick<
  EstadosActividadesRepositorio,
  'buscarParaIniciar' | 'buscarParaArchivar' | 'iniciar' | 'archivar' | 'vencerInvitacionesPendientes' | 'buscarParticipantes'
>;

export interface DependenciasEstadosActividades {
  /** Para buscar las actividades a procesar, fuera de una transacción. */
  repositorio: Pick<Repositorio, 'buscarParaIniciar' | 'buscarParaArchivar'>;
  /** Corre `operacion` en una transacción con un repositorio que usa esa transacción. */
  enTransaccion: <T>(operacion: (repositorio: Repositorio) => Promise<T>) => Promise<T>;
  eventos: { actividadArchivada: Observable<ActividadArchivada> };
  logger: Pick<Logger, 'info' | 'error'>;
  /** Se reemplaza en las pruebas. */
  ahora?: () => Date;
}

/** CU41 paso 8: lo que hizo una ejecución de una tarea. */
export interface ResultadoDeEjecucion {
  /** Actividades que cambiaron de estado en esta ejecución. */
  actualizadas: string[];
  /** Actividades que fallaron; conservan su estado y se reintentan en la próxima ejecución (ER1). */
  fallidas: string[];
}

type Tarea = 'inicio' | 'archivado';

/**
 * CU41 – Actualizar el estado de las actividades. Lo ejecutan las tareas programadas (estados-actividades.tareas.ts);
 * el paso a Iniciada también se dispara al consultar una actividad (iniciarSiCorresponde).
 */
export class EstadosActividadesServicio {
  private readonly ahora: () => Date;

  constructor(private readonly dependencias: DependenciasEstadosActividades) {
    this.ahora = dependencias.ahora ?? (() => new Date());
  }

  /** CU41 pasos 1 a 4: pasa a Iniciada las actividades Programadas cuya fecha y hora de inicio ya llegó. */
  async iniciarActividades(): Promise<ResultadoDeEjecucion> {
    const ahora = this.ahora();
    const pendientes = await this.dependencias.repositorio.buscarParaIniciar(ahora);
    const resultado = await this.procesarCadaUna('inicio', pendientes, (actividadId) => this.iniciarUna(actividadId, ahora));
    this.registrar('inicio', resultado);
    return resultado;
  }

  /**
   * CU41 a demanda: lo usan el detalle (CU09) y unirse (CU11) para no esperar a la próxima ejecución de la tarea.
   * Devuelve true si la actividad pasó a Iniciada. Si falla, se registra y devuelve false: quien la llama sigue
   * con el estado que tenía y la tarea programada la reintenta (ER1).
   */
  async iniciarSiCorresponde(actividadId: string): Promise<boolean> {
    try {
      return await this.iniciarUna(actividadId, this.ahora());
    } catch (error) {
      this.dependencias.logger.error(
        { evento: 'cu41_inicio_a_demanda_fallido', err: error, actividadId },
        'No se pudo pasar la actividad a Iniciada al consultarla; se reintenta en la próxima ejecución de la tarea',
      );
      return false;
    }
  }

  /** CU41 pasos 3 y 4 para una actividad, en su propia transacción. Devuelve false si no hubo que cambiarla (E1, E2). */
  private iniciarUna(actividadId: string, ahora: Date): Promise<boolean> {
    return this.dependencias.enTransaccion(async (repositorio) => {
      const seInicio = await repositorio.iniciar(actividadId, ahora);
      // Paso 4: gastos, pagos y valoraciones se habilitan solos con el estado Iniciada (CU23, CU21);
      // las invitaciones pendientes siguen vigentes (CU17, CU18).
      // Pendiente: CU35 RN7 – eliminar la lista de espera y notificar a los anotados, en esta misma transacción
      // Pendiente: CU15 RN11 – dejar de pedir el pronóstico a n8n (hoy todavía no se pide)
      return seInicio;
    });
  }

  /** CU41 pasos 5 a 7 y CU32 A1: archiva las actividades Iniciadas que cumplieron 14 días desde su inicio. */
  async archivarActividades(): Promise<ResultadoDeEjecucion> {
    const ahora = this.ahora();
    const pendientes = await this.dependencias.repositorio.buscarParaArchivar(ahora);
    const resultado = await this.procesarCadaUna('archivado', pendientes, async (actividadId) => {
      const archivada = await this.dependencias.enTransaccion((repositorio) =>
        this.archivarEnTransaccion(repositorio, actividadId, ahora),
      );
      if (archivada === null) {
        return false;
      }
      // Después del commit: una falla al notificar no deshace el archivado (ER2)
      this.dependencias.eventos.actividadArchivada.notificar(archivada);
      return true;
    });
    this.registrar('archivado', resultado);
    return resultado;
  }

  private async archivarEnTransaccion(
    repositorio: Repositorio,
    actividadId: string,
    ahora: Date,
  ): Promise<ActividadArchivada | null> {
    const nombre = await repositorio.archivar(actividadId, ahora);
    if (nombre === null) {
      return null; // E1 y E2: otro caso de uso u otra ejecución ya la cambió
    }
    // Gastos y pagos quedan en solo lectura con el estado Archivada (CU32 RN5)
    await repositorio.vencerInvitacionesPendientes(actividadId);
    // Pendiente: CU16 – dejar el chat grupal en solo lectura, cuando exista
    const participantes = await repositorio.buscarParticipantes(actividadId);
    return { actividadId, nombre, participantes };
  }

  /**
   * ER1: cada actividad se procesa por separado. Si una falla, se registra con su id, no queda a medias
   * (su transacción se revierte) y se sigue con las demás. `procesar` devuelve false si no hubo que cambiarla.
   */
  private async procesarCadaUna(
    tarea: Tarea,
    actividades: string[],
    procesar: (actividadId: string) => Promise<boolean>,
  ): Promise<ResultadoDeEjecucion> {
    const resultado: ResultadoDeEjecucion = { actualizadas: [], fallidas: [] };
    for (const actividadId of actividades) {
      try {
        const cambio = await procesar(actividadId);
        if (cambio) {
          resultado.actualizadas.push(actividadId);
        }
      } catch (error) {
        resultado.fallidas.push(actividadId);
        this.dependencias.logger.error(
          { evento: `cu41_${tarea}_actividad_fallida`, err: error, actividadId },
          'No se pudo actualizar el estado de la actividad; se reintenta en la próxima ejecución',
        );
      }
    }
    return resultado;
  }

  /** CU41 paso 8 y A1: el resultado de cada ejecución queda en el log. */
  private registrar(tarea: Tarea, resultado: ResultadoDeEjecucion): void {
    const sinCambios = resultado.actualizadas.length === 0 && resultado.fallidas.length === 0;
    if (sinCambios) {
      this.dependencias.logger.info({ evento: `cu41_${tarea}_sin_cambios` }, 'La tarea terminó sin actividades para actualizar');
      return;
    }
    this.dependencias.logger.info(
      {
        evento: `cu41_${tarea}_ejecutada`,
        actualizadas: resultado.actualizadas.length,
        fallidas: resultado.fallidas,
      },
      `Tarea de ${tarea} de actividades ejecutada`,
    );
  }
}
