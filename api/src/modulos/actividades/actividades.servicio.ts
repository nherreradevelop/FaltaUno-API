import { errores } from '../../comun/errores';
import { Actividad } from './actividad.entidad';
import {
  aActividadEncontradaDto,
  aDetalleActividadDto,
  aParticipantesDto,
  ESTADOS_VIGENTES,
  TAMANO_PAGINA_BUSQUEDA,
  TAMANO_PAGINA_PARTICIPANTES,
  TAMANO_PAGINA_INICIADAS,
  type DetalleActividadDto,
  type EstadoVigente,
  type FiltrosDeBusqueda,
  type ParticipantesDto,
  type ResultadoDeBusquedaDto,
  type ResultadoDeIniciadasDto,
  type ResultadoDeMisActividadesDto,
} from './actividades.dto';
import type { ActividadesRepositorio } from './actividades.repositorio';
import type { EstadosActividadesServicio } from '../estados-actividades/estados-actividades.servicio';
import type { ActividadParaPronostico, PronosticoServicio } from '../pronostico/pronostico.servicio';

/** Solo los métodos que usa este servicio: permite probarlo con dobles en memoria. */
export interface DependenciasActividades {
  actividades: Pick<
    ActividadesRepositorio,
    | 'buscarDisponibles'
    | 'buscarDetalle'
    | 'buscarRelacion'
    | 'buscarParticipantes'
    | 'buscarIniciadasDeParticipante'
    | 'buscarPropiasDeParticipante'
    | 'tieneIniciadasHoy'
  >;
  /** CU41 a demanda: el detalle pasa a Iniciada una actividad que ya empezó, sin esperar a la tarea programada. */
  estados: Pick<EstadosActividadesServicio, 'iniciarSiCorresponde'>;
  /** CU15: completa el enlace al pronóstico si quedó vacío. Sin él, el detalle solo muestra el pronóstico enlazado. */
  pronostico?: Pick<PronosticoServicio, 'enlazarDesdeBase'>;
  /** Se reemplaza en las pruebas. */
  ahora?: () => Date;
}

/** CU09 E2: la actividad no existe. También se usa para un id con formato inválido. */
export function actividadNoDisponible() {
  return errores.noEncontrado('ACTIVIDAD_NO_DISPONIBLE', 'La actividad no está disponible.');
}

/**
 * Quién ve el punto de partida de los demás (CU11 paso 5). Decisión del equipo del 21/11/2026, pendiente de pasar
 * a la ficha: lo ven quienes forman parte de la actividad (participantes y organizador), no cualquiera que abra el detalle.
 * Si se decide ocultarlo, alcanza con cambiar esta función.
 */
export function puedeVerPuntosDePartida(participaQuienConsulta: boolean): boolean {
  return participaQuienConsulta;
}

/** CU15: lo que necesita el pronóstico para buscar el informe de la actividad (lugar de destino, día y deporte). */
function datosParaPronostico(actividad: Actividad): ActividadParaPronostico {
  return {
    actividadId: actividad.id,
    deporteId: actividad.deporte.id,
    deporteNombre: actividad.deporte.nombre,
    lat: actividad.destino.lat,
    lng: actividad.destino.lng,
    fechaHoraInicio: actividad.fechaHoraInicio.toISOString(),
  };
}

export class ActividadesServicio {
  constructor(private readonly dependencias: DependenciasActividades) {}

  /**
   * CU14 FP y E1: identidad de sesión, programadas e iniciadas (o solo el estado pedido); el plazo de gastos conserva el
   * cálculo de dominio y los cupos se muestran como en Explorar.
   */
  async obtenerMisActividades(usuarioId: string, pagina: number, estado?: EstadoVigente): Promise<ResultadoDeMisActividadesDto> {
    const estados = estado ? [estado] : ESTADOS_VIGENTES;
    const resultado = await this.dependencias.actividades.buscarPropiasDeParticipante(
      usuarioId,
      pagina,
      TAMANO_PAGINA_BUSQUEDA,
      estados,
    );
    return {
      actividades: resultado.actividades.map((actividad) => ({
        ...actividad,
        fechaHoraInicio: actividad.fechaHoraInicio.toISOString(),
        fechaLimiteGastos:
          actividad.estado === 'iniciada' ? Actividad.calcularFechaLimiteGastos(actividad.fechaHoraInicio).toISOString() : null,
        cuposLibres: Math.max(0, actividad.cupoMaximo - actividad.cuposOcupados),
      })),
      pagina,
      hayMas: resultado.hayMas,
    };
  }

  /** CU42 FP y E1: solo actividades iniciadas propias; una lista vacía es un resultado válido. */
  async obtenerIniciadas(usuarioId: string, pagina: number): Promise<ResultadoDeIniciadasDto> {
    const resultado = await this.dependencias.actividades.buscarIniciadasDeParticipante(
      usuarioId,
      pagina,
      TAMANO_PAGINA_INICIADAS,
    );
    return {
      actividades: resultado.actividades.map((actividad) => ({
        ...actividad,
        estado: 'iniciada',
        fechaHoraInicio: actividad.fechaHoraInicio.toISOString(),
        fechaLimiteGastos: Actividad.calcularFechaLimiteGastos(actividad.fechaHoraInicio).toISOString(),
      })),
      pagina,
      hayMas: resultado.hayMas,
    };
  }

  /**
   * CU08 – Buscar actividades. Devuelve una página de actividades disponibles que cumplen los filtros.
   * Una lista vacía es el caso E1: el cliente informa que no hay actividades y sugiere crear una.
   */
  async buscar(usuarioId: string, filtros: FiltrosDeBusqueda, pagina: number): Promise<ResultadoDeBusquedaDto> {
    // CU42 A4: la marca viaja con la consulta de Explorar, sin depender de los filtros ni de la página.
    // Solo la sección "otras" la consulta: se evita repetir el mismo EXISTS para los tres grupos del dashboard.
    const [encontradas, hayIniciadasHoy] = await Promise.all([
      this.dependencias.actividades.buscarDisponibles(filtros, pagina, TAMANO_PAGINA_BUSQUEDA, usuarioId),
      filtros.grupo === 'otras'
        ? this.dependencias.actividades.tieneIniciadasHoy(usuarioId, new Date())
        : Promise.resolve(undefined),
    ]);
    return {
      actividades: encontradas.actividades.map((encontrada) => aActividadEncontradaDto(encontrada, usuarioId)),
      pagina,
      hayMas: encontradas.hayMas,
      ...(hayIniciadasHoy !== undefined ? { hayIniciadasHoy } : {}),
    };
  }

  /**
   * CU09 – Detalle de actividad.
   * Cualquier usuario autenticado puede verlo, participe o no (RN1). Una actividad cancelada o archivada
   * también se muestra (E1, RN3, RN5): lo que cambia son las opciones que se ofrecen (RN2).
   */
  async obtenerDetalle(usuarioId: string, actividadId: string): Promise<DetalleActividadDto> {
    const { actividades, estados } = this.dependencias;
    let detalle = await actividades.buscarDetalle(actividadId, usuarioId);
    if (detalle === null) {
      throw actividadNoDisponible(); // CU09 E2
    }

    // CU41 a demanda: si ya empezó y la tarea todavía no la pasó a Iniciada, se hace ahora y se vuelve a leer.
    // Solo pasa una vez en la vida de la actividad: en una consulta normal no se agrega ninguna escritura.
    if (detalle.actividad.debeIniciarse(this.ahora())) {
      const seInicio = await estados.iniciarSiCorresponde(actividadId);
      if (seInicio) {
        detalle = (await actividades.buscarDetalle(actividadId, usuarioId)) ?? detalle;
      }
    }

    // CU15: el enlace al pronóstico lo guarda la creación cuando n8n responde. Si n8n tardó más que el tope,
    // el informe quedó guardado pero sin enlace: se busca en la base, se enlaza y se vuelve a leer.
    // Una vez enlazado, las consultas siguientes no repiten la búsqueda.
    if (detalle.pronostico === null && this.dependencias.pronostico) {
      const seEnlazo = await this.dependencias.pronostico.enlazarDesdeBase(datosParaPronostico(detalle.actividad));
      if (seEnlazo) {
        detalle = (await actividades.buscarDetalle(actividadId, usuarioId)) ?? detalle;
      }
    }
    return aDetalleActividadDto(detalle, usuarioId);
  }

  /**
   * CU09 A1: participantes (usuarios registrados e invitados externos), de a TAMANO_PAGINA_PARTICIPANTES.
   * Incluye el punto de partida de cada uno solo si quien consulta puede verlo (puedeVerPuntosDePartida).
   */
  async obtenerParticipantes(usuarioId: string, actividadId: string, pagina: number): Promise<ParticipantesDto> {
    const { actividades } = this.dependencias;
    // Las dos consultas son independientes: se hacen en paralelo
    const [relacion, paginaDeParticipantes] = await Promise.all([
      actividades.buscarRelacion(actividadId, usuarioId),
      actividades.buscarParticipantes(actividadId, pagina, TAMANO_PAGINA_PARTICIPANTES),
    ]);
    if (!relacion.existe) {
      throw actividadNoDisponible(); // CU09 E2
    }
    return aParticipantesDto(paginaDeParticipantes, pagina, puedeVerPuntosDePartida(relacion.participa));
  }

  private ahora(): Date {
    return this.dependencias.ahora?.() ?? new Date();
  }
}
