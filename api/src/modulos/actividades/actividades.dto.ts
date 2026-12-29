import { z } from 'zod';
import {
  FRANJAS_HORARIAS,
  NIVELES_ACTIVIDAD,
  type EstadoActividad,
  type FranjaHoraria,
  type NivelActividad,
  type OpcionDeActividad,
  type RolEnActividad,
  type Ubicacion,
  ZONA_HORARIA,
} from './actividad.entidad';
import type {
  ActividadEncontrada,
  DetalleDeActividad,
  PaginaDeParticipantes,
  ParticipanteDeActividad,
  PronosticoDeActividad,
} from './actividades.repositorio';
import { armarTarjeta, tarjetaComoTexto, type TarjetaPronostico } from '../pronostico/tarjeta-pronostico';

/** CU08: la búsqueda se muestra de a 10 actividades. */
export const TAMANO_PAGINA_BUSQUEDA = 10;

/** CU42 RN4: tamaño fijo; permite recorrer todas las actividades con “Ver más”. */
export const TAMANO_PAGINA_INICIADAS = 10;

export const esquemaPaginaIniciadas = z.object({
  pagina: z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER).default(1),
});

export interface ActividadIniciadaDto {
  id: string;
  nombre: string;
  deporte: { id: number; nombre: string; icono: string | null };
  estado: 'iniciada';
  fechaHoraInicio: string;
  fechaLimiteGastos: string;
  departamento: string;
  esOrganizador: boolean;
}

export interface ResultadoDeIniciadasDto {
  actividades: ActividadIniciadaDto[];
  pagina: number;
  hayMas: boolean;
}

/** CU14: estados vigentes que muestra "Mis actividades". */
export const ESTADOS_VIGENTES = ['programada', 'iniciada'] as const;
export type EstadoVigente = (typeof ESTADOS_VIGENTES)[number];

/** CU14: página y, opcionalmente, un solo estado ("Próximas actividades" = programada; "Iniciadas" = iniciada). */
export const esquemaMisActividades = esquemaPaginaIniciadas.extend({
  estado: z.enum(ESTADOS_VIGENTES).optional(),
});

/** CU14 FP: actividades vigentes propias; el plazo se muestra solo cuando ya comenzaron. Los cupos, como en Explorar (CU08). */
export interface ActividadPropiaDto extends Omit<ActividadIniciadaDto, 'estado' | 'fechaLimiteGastos'> {
  estado: EstadoVigente;
  fechaLimiteGastos: string | null;
  cupoMaximo: number;
  cuposOcupados: number;
  cuposLibres: number;
}

export interface ResultadoDeMisActividadesDto {
  actividades: ActividadPropiaDto[];
  pagina: number;
  hayMas: boolean;
}

/** CU08 A5: opciones del filtro de ubicación. El departamento de cada actividad se calcula a partir del mapa (CU10). */
export const DEPARTAMENTOS = [
  'Artigas',
  'Canelones',
  'Cerro Largo',
  'Colonia',
  'Durazno',
  'Flores',
  'Florida',
  'Lavalleja',
  'Maldonado',
  'Montevideo',
  'Paysandú',
  'Río Negro',
  'Rivera',
  'Rocha',
  'Salto',
  'San José',
  'Soriano',
  'Tacuarembó',
  'Treinta y Tres',
] as const;

/** "1,3" → ["1", "3"]. Los filtros con varios valores (RN5) llegan separados por coma en la URL. */
const listaSeparadaPorComas = z
  .string()
  .optional()
  .transform((valor) =>
    valor
      ? valor
          .split(',')
          .map((parte) => parte.trim())
          .filter(Boolean)
      : [],
  );

const fechaSinHora = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha tiene que tener el formato AAAA-MM-DD.')
  .refine((valor) => !Number.isNaN(Date.parse(`${valor}T00:00:00Z`)), 'La fecha no es válida.')
  .optional();

/** Largo mínimo de la búsqueda por texto: con una sola letra coincidiría casi todo. */
export const LARGO_MINIMO_DE_BUSQUEDA = 2;

/**
 * Orden de la lista. recomendadas: por día y, dentro del día, por cercanía (RN1, el orden de siempre).
 * proximas: por fecha y hora. cercanas: por distancia al destino (sin ubicación, por fecha).
 */
export const ORDENES_DE_BUSQUEDA = ['recomendadas', 'proximas', 'cercanas'] as const;
export type OrdenDeBusqueda = (typeof ORDENES_DE_BUSQUEDA)[number];

/** CU08 FP, A1 a A6: filtros de la búsqueda (query string). Todos son opcionales y se combinan (RN4). */
export const esquemaBusqueda = z
  .object({
    grupo: z.enum(['gestionando', 'unido', 'otras']).optional(),
    deportes: listaSeparadaPorComas.pipe(
      z.array(z.coerce.number({ invalid_type_error: 'Los deportes tienen que ser números.' }).int().positive()),
    ),
    departamentos: listaSeparadaPorComas.pipe(z.array(z.enum(DEPARTAMENTOS, { message: 'Departamento inválido.' }))),
    niveles: listaSeparadaPorComas.pipe(z.array(z.enum(NIVELES_ACTIVIDAD as [NivelActividad, ...NivelActividad[]]))),
    franjas: listaSeparadaPorComas.pipe(
      z.array(
        z.enum(Object.keys(FRANJAS_HORARIAS) as [FranjaHoraria, ...FranjaHoraria[]], { message: 'Franja horaria inválida.' }),
      ),
    ),
    desde: fechaSinHora,
    hasta: fechaSinHora,
    cupoMaximo: z.coerce
      .number({ invalid_type_error: 'La cantidad de personas tiene que ser un número.' })
      .int('La cantidad de personas tiene que ser un número entero.')
      .min(1, 'La cantidad de personas tiene que ser al menos 1.')
      .optional(),
    // Búsqueda por nombre de la actividad o por lugar (dirección del destino y departamento). Vacía: sin filtro.
    texto: z
      .string()
      .trim()
      .max(100, 'La búsqueda puede tener hasta 100 caracteres.')
      .optional()
      .transform((valor) => (valor ? valor : undefined))
      .refine((valor) => valor === undefined || valor.length >= LARGO_MINIMO_DE_BUSQUEDA, {
        message: `Escribí al menos ${LARGO_MINIMO_DE_BUSQUEDA} letras para buscar.`,
      }),
    orden: z.enum(ORDENES_DE_BUSQUEDA, { message: 'Orden inválido.' }).default('recomendadas'),
    // Ubicación del usuario (GPS o navegador), solo para ordenar por cercanía (RN1). Si no dio permiso, no se envía.
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    pagina: z.coerce.number().int().min(1, 'La página empieza en 1.').default(1),
  })
  .superRefine((datos, contexto) => {
    if ((datos.lat === undefined) !== (datos.lng === undefined)) {
      contexto.addIssue({ code: 'custom', path: ['lat'], message: 'La ubicación necesita latitud y longitud.' });
    }
    if (datos.desde && datos.hasta && datos.desde > datos.hasta) {
      contexto.addIssue({ code: 'custom', path: ['hasta'], message: 'La fecha "hasta" no puede ser anterior a "desde".' });
    }
  });

export type DatosBusqueda = z.infer<typeof esquemaBusqueda>;

/** Filtros ya validados que recibe el repositorio. Una lista vacía significa "sin ese filtro". */
export interface FiltrosDeBusqueda {
  /** Sección del dashboard; si se omite, conserva la búsqueda general de disponibles. */
  grupo?: 'gestionando' | 'unido' | 'otras';
  deportes: number[];
  departamentos: string[];
  niveles: NivelActividad[];
  franjas: FranjaHoraria[];
  desde?: string;
  hasta?: string;
  cupoMaximo?: number;
  /** Nombre o lugar; sin tildes ni mayúsculas. */
  texto?: string;
  /** Sin valor: recomendadas. */
  orden?: OrdenDeBusqueda;
  ubicacion?: { lat: number; lng: number };
}

export function aFiltrosDeBusqueda(datos: DatosBusqueda): FiltrosDeBusqueda {
  const tieneUbicacion = datos.lat !== undefined && datos.lng !== undefined;
  return {
    ...(datos.grupo ? { grupo: datos.grupo } : {}),
    deportes: datos.deportes,
    departamentos: datos.departamentos,
    niveles: datos.niveles,
    franjas: datos.franjas,
    desde: datos.desde,
    hasta: datos.hasta,
    cupoMaximo: datos.cupoMaximo,
    texto: datos.texto,
    orden: datos.orden,
    ubicacion: tieneUbicacion ? { lat: datos.lat!, lng: datos.lng! } : undefined,
  };
}

/** Lo que se muestra de cada actividad en la búsqueda (definido por el equipo). */
export interface ActividadEncontradaDto {
  id: string;
  nombre: string;
  deporte: { id: number; nombre: string; icono: string | null };
  fechaHoraInicio: string;
  departamento: string;
  nivel: NivelActividad;
  cupoMaximo: number;
  cuposOcupados: number;
  cuposLibres: number;
  /** El organizador declaró que tiene vehículo; no garantiza asientos disponibles. */
  tieneVehiculo: boolean;
  /** El organizador marcó «Buscando traslado» al crear la actividad. */
  requiereVehiculo: boolean;
  /** Quién la organiza y su valoración promedio; null si el organizador cerró su cuenta. */
  organizador: { id: string; nombre: string; valoracionPromedio: number | null } | null;
  /** El cliente muestra "Organizada por ti". */
  esOrganizador: boolean;
}

export interface ResultadoDeBusquedaDto {
  /** CU42 A4: solo se incluye para grupo=otras; consulta todas las participaciones del usuario, al margen de los filtros. */
  hayIniciadasHoy?: boolean;
  actividades: ActividadEncontradaDto[];
  pagina: number;
  hayMas: boolean;
}

export function aActividadEncontradaDto(encontrada: ActividadEncontrada, usuarioId: string): ActividadEncontradaDto {
  const { actividad, organizador } = encontrada;
  return {
    id: actividad.id,
    nombre: actividad.nombre,
    deporte: { id: actividad.deporte.id, nombre: actividad.deporte.nombre, icono: actividad.deporte.icono },
    fechaHoraInicio: actividad.fechaHoraInicio.toISOString(),
    departamento: actividad.departamento,
    nivel: actividad.nivel,
    cupoMaximo: actividad.cupoMaximo,
    cuposOcupados: actividad.cuposOcupados,
    cuposLibres: actividad.cuposLibres(),
    tieneVehiculo: encontrada.tieneVehiculo,
    requiereVehiculo: encontrada.requiereVehiculo,
    organizador:
      organizador === null
        ? null
        : { id: organizador.id, nombre: organizador.nombre, valoracionPromedio: organizador.valoracionPromedio },
    esOrganizador: actividad.organizadorId === usuarioId,
  };
}

/** CU09 A1: la lista de participantes se pide de a 20 (valor técnico, no de negocio). */
export const TAMANO_PAGINA_PARTICIPANTES = 20;

/** CU09: id de la actividad que se consulta. */
export const esquemaIdDeActividad = z.string().uuid();

/** CU11 RN17: cantidad de invitados externos con los que se uniría. */
export const esquemaParteEstimada = z.object({ invitados: z.coerce.number().int().min(0).max(32766).default(0) });

/** CU09 A1: página de la lista de participantes (query ?pagina=N, empieza en 1). */
export const esquemaPaginaParticipantes = z.object({
  pagina: z.coerce
    .number({ invalid_type_error: 'La página tiene que ser un número.' })
    .int('La página tiene que ser un número entero.')
    .min(1, 'La página empieza en 1.')
    .default(1),
});

export interface PronosticoDto {
  /** Texto del pronóstico. Si hay tarjeta, es su versión en texto (para clientes que todavía no la muestran). */
  resumen: string;
  /** CU15: tarjeta con semáforo, datos destacados y textos; null en informes viejos (solo texto). */
  tarjeta: TarjetaPronostico | null;
  nivelRecomendado: null;
  interpretacionDisponible: boolean;
  fechaGeneracion: string;
}

/** CU09 FP: detalle completo de la actividad, el rol del usuario y las opciones que le corresponden. */
export interface DetalleActividadDto {
  id: string;
  nombre: string;
  deporte: { id: number; nombre: string; icono: string | null };
  /** RN4: Programada, Iniciada, Archivada o Cancelada. */
  estado: EstadoActividad;
  fechaHoraInicio: string;
  /** RN4: solo en estado Iniciada; null en los demás. */
  fechaLimiteGastos: string | null;
  nivel: NivelActividad;
  descripcion: string | null;
  /** null si la actividad no tiene punto de partida (CU10: el origen es opcional). */
  origen: Ubicacion | null;
  destino: Ubicacion;
  cupoMaximo: number;
  /** Participantes más invitados externos. */
  cuposOcupados: number;
  /** null si el organizador cerró su cuenta. */
  organizador: { id: string; nombre: string; fotoUrl: string | null } | null;
  /** En centésimos (120000 = $ 1.200); null si no corresponde. */
  costoEstimadoCentesimos: number | null;
  /** null si no hay información ambiental disponible. */
  pronostico: PronosticoDto | null;
  miRol: RolEnActividad;
  opciones: OpcionDeActividad[];
  /** CU20 FP paso 2: si el usuario silenció la actividad; null si no participa. */
  silenciada: boolean | null;
}

export interface ParticipanteDto {
  usuario: { id: string; nombre: string; fotoUrl: string | null } | null;
  esOrganizador: boolean;
  invitadosExternos: string[];
  /** null si no lo indicó o si quien consulta no puede verlo (solo lo ven quienes forman parte de la actividad). */
  puntoPartida: Ubicacion | null;
}

export interface ParticipantesDto {
  participantes: ParticipanteDto[];
  pagina: number;
  hayMas: boolean;
}

export function aDetalleActividadDto(detalle: DetalleDeActividad, usuarioId: string): DetalleActividadDto {
  const { actividad, organizador, pronostico } = detalle;
  const rol = actividad.rolDe(usuarioId, detalle.participaElUsuario);
  const fechaLimiteGastos = actividad.fechaLimiteGastos();

  return {
    id: actividad.id,
    nombre: actividad.nombre,
    deporte: { id: actividad.deporte.id, nombre: actividad.deporte.nombre, icono: actividad.deporte.icono },
    estado: actividad.estado,
    fechaHoraInicio: actividad.fechaHoraInicio.toISOString(),
    fechaLimiteGastos: fechaLimiteGastos === null ? null : fechaLimiteGastos.toISOString(),
    nivel: actividad.nivel,
    descripcion: actividad.descripcion,
    origen: actividad.origen,
    destino: actividad.destino,
    cupoMaximo: actividad.cupoMaximo,
    cuposOcupados: actividad.cuposOcupados,
    organizador,
    costoEstimadoCentesimos: actividad.costoEstimadoCentesimos,
    pronostico: pronostico === null ? null : aPronosticoDto(pronostico, actividad.deporte.nombre, actividad.fechaHoraInicio),
    miRol: rol,
    opciones: actividad.opcionesPara(rol),
    silenciada: detalle.silenciadaPorElUsuario,
  };
}

/** "15:43" → "15:00", en hora de Uruguay: el clima se guarda por hora en punto. */
function horaEnPunto(fecha: Date): string {
  const hora = new Intl.DateTimeFormat('es-UY', { timeZone: ZONA_HORARIA, hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(fecha)
    .find(({ type }) => type === 'hour')?.value;
  return `${(hora ?? '').padStart(2, '0')}:00`;
}

/** CU15: si el informe trae tarjeta, se arma con los datos de la actividad; si no, queda el texto de antes. */
function aPronosticoDto(pronostico: PronosticoDeActividad, deporte: string, fechaHoraInicio: Date): PronosticoDto {
  const tarjeta = armarTarjeta(pronostico.resumen, pronostico.datosAmbientales, deporte, horaEnPunto(fechaHoraInicio));
  return {
    resumen: tarjeta === null ? pronostico.resumen : tarjetaComoTexto(tarjeta),
    tarjeta,
    // El web lo valida como nivel o null; el nivel recomendado todavía no se calcula.
    nivelRecomendado: null,
    interpretacionDisponible: pronostico.interpretacionDisponible,
    fechaGeneracion: pronostico.fechaGeneracion.toISOString(),
  };
}

function aParticipanteDto(participante: ParticipanteDeActividad, mostrarPuntoDePartida: boolean): ParticipanteDto {
  return {
    usuario: participante.usuario,
    esOrganizador: participante.esOrganizador,
    invitadosExternos: participante.invitadosExternos,
    puntoPartida: mostrarPuntoDePartida ? participante.puntoPartida : null,
  };
}

export function aParticipantesDto(
  paginaDeParticipantes: PaginaDeParticipantes,
  pagina: number,
  mostrarPuntosDePartida: boolean,
): ParticipantesDto {
  return {
    participantes: paginaDeParticipantes.participantes.map((participante) =>
      aParticipanteDto(participante, mostrarPuntosDePartida),
    ),
    pagina,
    hayMas: paginaDeParticipantes.hayMas,
  };
}

// --- CU10 – Crear actividad ---

/** CU10 E1/E4: IDs resueltos por el servidor; el destino provisional tiene un identificador reservado. */
const lugarId = z.string().trim().min(1, 'Seleccioná una ubicación de Google Maps.').max(255);
export const esquemaCoordenadas = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict();

/** CU10: datos del formulario de alta. Los límites de texto/dinero corresponden al esquema SQL existente. Los límites de texto/dinero corresponden al esquema SQL existente. */
export const esquemaCrearActividad = z
  .object({
    nombre: z.string().trim().min(1, 'Ingresá el nombre.').max(100),
    descripcion: z.string().trim().min(1, 'Ingresá una descripción.').max(1000),
    deporteId: z.number().int().positive(),
    fechaHoraInicio: z.string().datetime({ offset: true, message: 'Ingresá fecha y hora con zona horaria.' }),
    cupoMaximo: z.number().int().min(2).max(32767),
    nivel: z.enum(NIVELES_ACTIVIDAD as [NivelActividad, ...NivelActividad[]]),
    origenPlaceId: lugarId.nullable().default(null),
    destinoPlaceId: lugarId.nullable().default(null),
    origenCoordenadas: esquemaCoordenadas.optional(),
    destinoCoordenadas: esquemaCoordenadas.optional(),
    tieneVehiculo: z.boolean(),
    lugaresVehiculo: z.number().int().min(0).max(32767).nullable(),
    requiereVehiculo: z.boolean(),
    invitados: z.array(z.string().trim().min(1, 'Ingresá el nombre del participante externo.').max(100)).max(32766),
    costoEstimadoCentavos: z.number().int().min(0).max(999999999999).nullable(),
    // CU10 RN12: el organizador puede exigir comprobante en los gastos y pagos
    comprobanteObligatorio: z.boolean().default(false),
  })
  .strict()
  .superRefine((datos, contexto) => {
    if (datos.origenPlaceId && datos.origenCoordenadas) {
      contexto.addIssue({
        code: 'custom',
        path: ['origenPlaceId'],
        message: 'Elegí un lugar o un pin para el origen, no ambos.',
      });
    }
    if (Boolean(datos.destinoPlaceId) === Boolean(datos.destinoCoordenadas)) {
      contexto.addIssue({ code: 'custom', path: ['destinoPlaceId'], message: 'Seleccioná un lugar o un pin como destino.' });
    }
    if (datos.tieneVehiculo && datos.lugaresVehiculo === null) {
      contexto.addIssue({ code: 'custom', path: ['lugaresVehiculo'], message: 'Indicá cuántas personas podés llevar.' });
    }
    if (!datos.tieneVehiculo && datos.lugaresVehiculo !== null) {
      contexto.addIssue({ code: 'custom', path: ['lugaresVehiculo'], message: 'Solo indicá lugares si tenés vehículo.' });
    }
  });

export const esquemaClaveIdempotencia = z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/, 'Falta una clave válida para este intento.');
export const esquemaBusquedaUbicacion = z.object({
  texto: z.string().trim().min(3, 'Ingresá al menos tres caracteres.').max(200),
  sesion: z.string().uuid(),
});
export const esquemaConsultaPunto = z.object({
  lat: z.string().trim().min(1).pipe(z.coerce.number().min(-90).max(90)),
  lng: z.string().trim().min(1).pipe(z.coerce.number().min(-180).max(180)),
});
export const esquemaConsultaLugar = z.object({ placeId: lugarId });

/**
 * CU11 FP pasos 5 y 6: datos con los que el usuario se une.
 * Vehículo: mismas reglas de forma que el CU10. El punto de partida es opcional siempre (paso 5, RN10), con o sin vehículo.
 */
export const esquemaUnirseActividad = z
  .object({
    tieneVehiculo: z.boolean(),
    lugaresVehiculo: z.number().int().min(0).max(32767).nullable(),
    puntoPartidaPlaceId: lugarId.nullable().default(null),
    puntoPartidaCoordenadas: esquemaCoordenadas.optional(),
    // RN9: el único límite de invitados es el cupo, que se verifica en el servicio
    invitados: z.array(z.string().trim().min(1, 'Ingresá el nombre del invitado.').max(100)).max(32766),
  })
  .strict()
  .superRefine((datos, contexto) => {
    if (datos.puntoPartidaPlaceId && datos.puntoPartidaCoordenadas) {
      contexto.addIssue({
        code: 'custom',
        path: ['puntoPartidaPlaceId'],
        message: 'Elegí un lugar o un pin como punto de partida, no ambos.',
      });
    }
    if (datos.tieneVehiculo && datos.lugaresVehiculo === null) {
      contexto.addIssue({ code: 'custom', path: ['lugaresVehiculo'], message: 'Indicá cuántas personas podés llevar.' });
    }
    if (!datos.tieneVehiculo && datos.lugaresVehiculo !== null) {
      contexto.addIssue({ code: 'custom', path: ['lugaresVehiculo'], message: 'Solo indicá lugares si tenés vehículo.' });
    }
  });

export type DatosUnirseActividad = z.infer<typeof esquemaUnirseActividad>;

/** CU11 FP paso 8: cupos de la actividad después de la incorporación. */
export interface IncorporacionDto {
  actividadId: string;
  cupoMaximo: number;
  /** Participantes más invitados externos, ya contando al usuario y sus invitados. */
  cuposOcupados: number;
  cuposLibres: number;
}

/** CU31: largo máximo del motivo opcional (acordado con el equipo; va en la notificación al removido). */
export const LARGO_MAXIMO_MOTIVO_REMOCION = 200;

/** CU31 pasos 3 y 4: el motivo es opcional; vacío o solo espacios cuenta como que no se indicó. */
export const esquemaRemoverParticipante = z
  .object({
    motivo: z
      .string()
      .trim()
      .max(LARGO_MAXIMO_MOTIVO_REMOCION, `El motivo puede tener hasta ${LARGO_MAXIMO_MOTIVO_REMOCION} caracteres.`)
      .nullable()
      .optional()
      .transform((motivo) => (motivo ? motivo : null)),
  })
  .strict();

export type DatosRemoverParticipante = z.infer<typeof esquemaRemoverParticipante>;

/** CU31: id del usuario a remover (parámetro de la ruta). */
export const esquemaIdDeParticipante = z.string().uuid();

/** CU31 paso 9: cupos de la actividad después de la remoción, para actualizar la pantalla sin otra consulta. */
export interface RemocionDto {
  actividadId: string;
  cupoMaximo: number;
  cuposOcupados: number;
  cuposLibres: number;
}

export type DatosCrearActividad = z.infer<typeof esquemaCrearActividad>;

export interface UbicacionActividad {
  direccion: string;
  lat: number;
  lng: number;
  departamento: string;
}

export interface SugerenciaUbicacion {
  placeId: string;
  descripcion: string;
}

export interface ActividadCreadaDto {
  id: string;
  nombre: string;
  estado: 'programada';
  cantidadParticipantes: number;
  cuposDisponibles: number;
  costoEstimadoCentavos: number | null;
  costoPorPersonaCentavos: number | null;
  destinoProvisional: boolean;
}

/** Preview orientativo: el costo real y los balances corresponden a otros CU. */
export function aActividadCreada(
  id: string,
  datos: Pick<DatosCrearActividad, 'nombre' | 'invitados' | 'cupoMaximo' | 'costoEstimadoCentavos'>,
  destinoProvisional = false,
): ActividadCreadaDto {
  const cantidadParticipantes = 1 + datos.invitados.length;
  return {
    id,
    nombre: datos.nombre,
    estado: 'programada',
    destinoProvisional,
    cantidadParticipantes,
    cuposDisponibles: datos.cupoMaximo - cantidadParticipantes,
    costoEstimadoCentavos: datos.costoEstimadoCentavos,
    costoPorPersonaCentavos:
      datos.costoEstimadoCentavos === null ? null : Math.round(datos.costoEstimadoCentavos / cantidadParticipantes),
  };
}

/** CU20: true silencia (FP) y false reactiva (A1). Se fija el valor, no se alterna (RN7). */
export const esquemaCambiarSilencio = z.object({ silenciada: z.boolean() }).strict();

/** CU20 FP paso 7 y A1 paso 4: la preferencia que quedó guardada. */
export interface SilencioDto {
  silenciada: boolean;
}
