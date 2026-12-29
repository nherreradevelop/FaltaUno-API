import { errores } from '../../comun/errores';
import type { Deporte } from '../deportes/deporte.entidad';
import type { DatosCrearActividad } from './actividades.dto';

export type EstadoActividad = 'programada' | 'iniciada' | 'archivada' | 'cancelada';
export type NivelActividad = 'principiante' | 'intermedio' | 'avanzado';
export const NIVELES_ACTIVIDAD: NivelActividad[] = ['principiante', 'intermedio', 'avanzado'];

/** CU08 A4: franjas horarias, en hora de Uruguay. Las horas son inclusive. */
export type FranjaHoraria = 'manana' | 'tarde' | 'noche';
export const FRANJAS_HORARIAS: Record<FranjaHoraria, { desdeHora: number; hastaHora: number }> = {
  manana: { desdeHora: 0, hastaHora: 11 }, // 00:00 a 11:59
  tarde: { desdeHora: 12, hastaHora: 19 }, // 12:00 a 19:59
  noche: { desdeHora: 20, hastaHora: 23 }, // 20:00 a 23:59
};

/** Las fechas y franjas de las actividades se interpretan en la hora de Uruguay. */
export const ZONA_HORARIA = 'America/Montevideo';

/** CU09 FP paso 3: relación del usuario con la actividad. */
export type RolEnActividad = 'organizador' | 'participante' | 'ninguno';

/** CU09 FP paso 4 y A1/A2: opciones que el detalle puede ofrecer. */
export type OpcionDeActividad =
  | 'verParticipantes'
  | 'verMapa'
  | 'unirse'
  | 'abandonar'
  | 'verChat'
  | 'verGastos'
  | 'invitarAmigos'
  | 'modificarParticipacion'
  | 'silenciar'
  | 'valorar'
  | 'compartir'
  | 'editar'
  | 'removerParticipantes'
  | 'cancelar'
  | 'archivar';

export interface Ubicacion {
  direccion: string;
  lat: number;
  lng: number;
}

interface ReglaDeOpcion {
  roles: RolEnActividad[];
  estados: EstadoActividad[];
}

const TODOS_LOS_ROLES: RolEnActividad[] = ['organizador', 'participante', 'ninguno'];
const QUIENES_FORMAN_PARTE: RolEnActividad[] = ['organizador', 'participante'];
const TODOS_LOS_ESTADOS: EstadoActividad[] = ['programada', 'iniciada', 'archivada', 'cancelada'];

/**
 * CU09 FP paso 4, RN2 y RN5: quién ve cada opción y en qué estados.
 * Sale del glosario de estados y de las precondiciones de cada CU (matriz aprobada en el plan del CU09).
 * "unirse" además necesita cupo libre: se resuelve en admiteIncorporaciones (RN3).
 */
const REGLAS_DE_OPCIONES: Record<OpcionDeActividad, ReglaDeOpcion> = {
  verParticipantes: { roles: TODOS_LOS_ROLES, estados: TODOS_LOS_ESTADOS }, // A1
  verMapa: { roles: TODOS_LOS_ROLES, estados: TODOS_LOS_ESTADOS }, // A2
  // Pendiente: CU18 – con la actividad Iniciada solo se podrá unir quien acepte una invitación, no navegando a ella
  unirse: { roles: ['ninguno'], estados: ['programada'] }, // CU11
  abandonar: { roles: ['participante'], estados: ['programada', 'iniciada'] }, // CU12 RN1 y RN2: el organizador no abandona
  verChat: { roles: QUIENES_FORMAN_PARTE, estados: TODOS_LOS_ESTADOS }, // CU16 RN5–RN6: lectura también en canceladas
  verGastos: { roles: QUIENES_FORMAN_PARTE, estados: TODOS_LOS_ESTADOS }, // CU34 RN4 y CU13 RN6
  invitarAmigos: { roles: QUIENES_FORMAN_PARTE, estados: ['programada'] }, // CU17
  modificarParticipacion: { roles: QUIENES_FORMAN_PARTE, estados: ['programada'] }, // CU28
  silenciar: { roles: QUIENES_FORMAN_PARTE, estados: ['programada', 'iniciada'] }, // CU20
  valorar: { roles: QUIENES_FORMAN_PARTE, estados: ['iniciada', 'archivada'] }, // CU21, RN5
  compartir: { roles: TODOS_LOS_ROLES, estados: ['programada', 'iniciada'] }, // CU19
  editar: { roles: ['organizador'], estados: ['programada'] }, // CU29
  removerParticipantes: { roles: ['organizador'], estados: ['programada'] }, // CU31
  cancelar: { roles: ['organizador'], estados: ['programada'] }, // CU13
  archivar: { roles: ['organizador'], estados: ['iniciada'] }, // CU32
};

/** CU11 paso 4: por qué un usuario no puede unirse. Cada motivo corresponde a un flujo de la ficha. */
export type MotivoSinIncorporacion =
  | 'cancelada' // E3
  | 'yaNoAdmite' // E2: iniciada, archivada o con la hora de inicio ya cumplida
  | 'yaParticipa' // RN2 (incluye al organizador, RN6)
  | 'completa' // E1
  | 'faltanLugaresParaInvitados'; // RN7/RN9: hay lugar, pero no para el usuario y todos sus invitados

/** CU31 paso 5: por qué no se puede remover a un participante. Cada motivo corresponde a una regla o flujo de la ficha. */
export type MotivoSinRemocion =
  | 'noEsOrganizador' // RN1
  | 'yaNoAdmiteCambios' // E2 / RN2: no está Programada o su hora de inicio ya llegó
  | 'esElOrganizador' // E3 / RN3
  | 'yaNoParticipa'; // E1

/** CU12 paso 3: por qué alguien no puede salir. Los gastos y saldos pendientes se evalúan aparte (A2, E2 y E3). */
export type MotivoSinSalida =
  | 'yaNoAdmiteCambios' // E1: archivada o cancelada
  | 'esElOrganizador' // RN2
  | 'yaNoParticipa';

/**
 * CU21 E2 y glosario: los participantes pueden valorarse con la actividad Iniciada o Archivada.
 * Es la misma regla que decide si el detalle ofrece "valorar" (CU09 RN5).
 */
export function admiteValoraciones(estado: EstadoActividad): boolean {
  return REGLAS_DE_OPCIONES.valorar.estados.includes(estado);
}

/** Glosario, Estado Iniciada: dura 14 días desde el inicio; ese es el plazo para registrar gastos y pagos. */
const DIAS_PARA_REGISTRAR_GASTOS = 14;
const MILISEGUNDOS_POR_DIA = 24 * 60 * 60 * 1000;

/** Actividad deportiva (diagrama de clases). */
export class Actividad {
  constructor(
    readonly id: string,
    readonly nombre: string,
    readonly deporte: Deporte,
    readonly estado: EstadoActividad,
    readonly fechaHoraInicio: Date,
    readonly nivel: NivelActividad,
    readonly descripcion: string | null,
    /** null si el organizador no indicó punto de partida (CU10: el origen es opcional). */
    readonly origen: Ubicacion | null,
    readonly destino: Ubicacion,
    /** Departamento del destino, calculado a partir del mapa al crear la actividad (CU10). Lo usa el filtro del CU08 A5. */
    readonly departamento: string,
    readonly cupoMaximo: number,
    /** Participantes más sus invitados externos: los invitados también ocupan cupo (CU10 RN9, CU28 RN2). */
    readonly cuposOcupados: number,
    /** null si el organizador cerró su cuenta (CU33). */
    readonly organizadorId: string | null,
    /** En centésimos para no operar con decimales; null si no se indicó. */
    readonly costoEstimadoCentesimos: number | null,
  ) {}

  cuposLibres(): number {
    return Math.max(0, this.cupoMaximo - this.cuposOcupados);
  }

  /** Glosario: "Completa" es una actividad Programada sin cupos libres (no es un estado). */
  estaCompleta(): boolean {
    return this.estado === 'programada' && this.cuposLibres() === 0;
  }

  /** CU09 RN3 y glosario: solo una actividad Programada con cupo libre admite nuevas incorporaciones. */
  admiteIncorporaciones(): boolean {
    return this.estado === 'programada' && !this.estaCompleta();
  }

  /** CU41 paso 2: una actividad Programada cuya fecha y hora de inicio ya llegó tiene que pasar a Iniciada. */
  debeIniciarse(ahora: Date): boolean {
    return this.estado === 'programada' && this.fechaHoraInicio <= ahora;
  }

  /**
   * CU11 paso 4: verifica si el usuario puede unirse ocupando `lugaresPedidos` (él más sus invitados, RN5).
   * Devuelve el motivo del rechazo, o null si puede unirse.
   * E2 también contempla la hora: entre una ejecución y otra del CU41, la actividad puede seguir Programada aunque ya empezó.
   */
  motivoSinIncorporacion(lugaresPedidos: number, yaParticipa: boolean, ahora: Date): MotivoSinIncorporacion | null {
    if (this.estado === 'cancelada') {
      return 'cancelada';
    }
    const yaEmpezo = this.fechaHoraInicio <= ahora;
    if (this.estado !== 'programada' || yaEmpezo) {
      return 'yaNoAdmite';
    }
    if (yaParticipa) {
      return 'yaParticipa';
    }
    if (this.estaCompleta()) {
      return 'completa';
    }
    if (lugaresPedidos > this.cuposLibres()) {
      return 'faltanLugaresParaInvitados';
    }
    return null;
  }

  /**
   * CU31 paso 5: verifica que quien pide sea el organizador, que la actividad siga admitiendo cambios en sus
   * participantes y que la persona a remover sea un participante (no el organizador) que todavía forma parte.
   * Igual que en el CU11, la hora cuenta: entre una ejecución y otra del CU41 la actividad puede seguir Programada aunque ya empezó.
   */
  motivoSinRemocion(
    solicitanteId: string,
    removido: { participa: boolean; esOrganizador: boolean },
    ahora: Date,
  ): MotivoSinRemocion | null {
    if (this.organizadorId !== solicitanteId) {
      return 'noEsOrganizador';
    }
    const yaEmpezo = this.fechaHoraInicio <= ahora;
    if (!REGLAS_DE_OPCIONES.removerParticipantes.estados.includes(this.estado) || yaEmpezo) {
      return 'yaNoAdmiteCambios';
    }
    if (removido.esOrganizador) {
      return 'esElOrganizador';
    }
    if (!removido.participa) {
      return 'yaNoParticipa';
    }
    return null;
  }

  /** CU12 RN1 y RN2: se puede salir antes de empezar o ya iniciada, salvo quien organiza. */
  motivoSinSalida(quienSale: { participa: boolean; esOrganizador: boolean }): MotivoSinSalida | null {
    if (!quienSale.participa) {
      return 'yaNoParticipa';
    }
    if (quienSale.esOrganizador) {
      return 'esElOrganizador';
    }
    if (!REGLAS_DE_OPCIONES.abandonar.estados.includes(this.estado)) {
      return 'yaNoAdmiteCambios';
    }
    return null;
  }

  /** CU09 RN4: en estado Iniciada se indica la fecha límite para registrar gastos y pagos. */
  fechaLimiteGastos(): Date | null {
    if (this.estado !== 'iniciada') {
      return null;
    }
    return Actividad.calcularFechaLimiteGastos(this.fechaHoraInicio);
  }

  /** CU09 RN4 y CU42: el listado y el detalle usan el mismo plazo del dominio. */
  static calcularFechaLimiteGastos(fechaHoraInicio: Date): Date {
    return new Date(fechaHoraInicio.getTime() + DIAS_PARA_REGISTRAR_GASTOS * MILISEGUNDOS_POR_DIA);
  }

  /** CU09 FP paso 3. El organizador también tiene participación (CU10 paso 10), pero su rol es organizador. */
  rolDe(usuarioId: string, participa: boolean): RolEnActividad {
    if (this.organizadorId === usuarioId) {
      return 'organizador';
    }
    if (participa) {
      return 'participante';
    }
    return 'ninguno';
  }

  /** CU09 FP paso 4 y RN2: opciones según el rol del usuario y el estado de la actividad. */
  opcionesPara(rol: RolEnActividad): OpcionDeActividad[] {
    const opciones = Object.keys(REGLAS_DE_OPCIONES) as OpcionDeActividad[];
    return opciones.filter((opcion) => this.correspondeOpcion(opcion, rol));
  }

  /** CU20 paso 4 y A1 paso 2: la misma matriz del detalle decide si se puede cambiar el silencio. */
  permiteSilenciar(rol: RolEnActividad): boolean {
    return this.correspondeOpcion('silenciar', rol);
  }

  private correspondeOpcion(opcion: OpcionDeActividad, rol: RolEnActividad): boolean {
    const regla = REGLAS_DE_OPCIONES[opcion];
    const rolPermitido = regla.roles.includes(rol);
    const estadoPermitido = regla.estados.includes(this.estado);
    if (!rolPermitido || !estadoPermitido) {
      return false;
    }
    // CU09 RN3 / E1: sin cupo o fuera de Programada no se ofrece unirse
    if (opcion === 'unirse') {
      return this.admiteIncorporaciones();
    }
    return true;
  }
}

/**
 * CU10: actividad por crear, todavía sin id ni estado. Agrupa las reglas que dependen solo de los datos del formulario.
 * Se valida al abrir el alta y otra vez dentro de la transacción (RN1, RN2, RN5).
 */
export class NuevaActividad {
  constructor(readonly datos: DatosCrearActividad) {}

  /** CU10 RN1/RN2/RN5: se vuelve a validar al guardar, no solo al abrir el formulario. */
  validarCreacion(maximoParticipantes: number, ahora: Date): void {
    const campos: Record<string, string> = {};
    if (new Date(this.datos.fechaHoraInicio) <= ahora) {
      campos.fechaHoraInicio = 'La fecha y hora deben ser futuras.';
    }
    if (this.datos.cupoMaximo > maximoParticipantes) {
      campos.cupoMaximo = `El máximo permitido es ${maximoParticipantes}.`;
    }
    if (this.datos.tieneVehiculo && this.datos.origenPlaceId === null && !this.datos.origenCoordenadas) {
      campos.origenPlaceId = 'Si tenés vehículo propio, seleccioná tu punto de origen.';
    }
    // Los invitados ocupan lugares igual que el organizador (CU11 RN5/RN6/RN9).
    if (1 + this.datos.invitados.length > this.datos.cupoMaximo) {
      campos.invitados = 'El organizador y los participantes externos no pueden superar el cupo.';
    }
    if (Object.keys(campos).length > 0) {
      throw errores.validacion(campos);
    }
  }
}
