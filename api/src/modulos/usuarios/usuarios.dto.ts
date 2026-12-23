import { z } from 'zod';
import type { AmistadEnPerfilDto } from '../amigos/amigos.dto';
import type { RelacionDeAmistad } from '../amigos/amistad.entidad';
import type { ActividadDelHistorial, EstadoActividad, PaginaDeHistorial } from '../actividades/actividades.repositorio';
import type { Deporte } from '../deportes/deporte.entidad';
import type { ResumenDeValoraciones } from '../valoraciones/valoraciones.repositorio';
import type { Usuario } from './usuario.entidad';
import type { PaginaDeUsuariosEncontrados, UsuarioEncontrado } from './usuarios.repositorio';

/** CU04 FP: el historial se muestra de a 10 actividades. */
export const TAMANO_PAGINA_HISTORIAL = 10;

/** CU04 A1: id del usuario cuyo perfil se consulta. */
export const esquemaIdDeUsuario = z.string().uuid();

/** CU04 FP: página del historial de actividades (query ?pagina=N, empieza en 1). */
export const esquemaPaginaHistorial = z.object({
  pagina: z.coerce
    .number({ invalid_type_error: 'La página tiene que ser un número.' })
    .int('La página tiene que ser un número entero.')
    .min(1, 'La página empieza en 1.')
    .default(1),
});

/** CU30 FP paso 5 (acordado con el equipo): el texto a buscar tiene al menos 2 letras. */
export const LARGO_MINIMO_BUSQUEDA = 2;

/** CU30 RN5 (acordado con el equipo): los resultados se muestran de a 20, como las listas de Amigos. */
export const TAMANO_PAGINA_BUSQUEDA = 20;

const LARGO_MAXIMO_BUSQUEDA = 100;
const MAXIMO_DEPORTES_EN_FILTRO = 20;

/** CU30 A1: ?deportes=1,3 (ids separados por coma). Vacío o ausente = sin filtro. */
const esquemaDeportesDelFiltro = z
  .string()
  .optional()
  .transform((valor) => (valor ?? '').split(',').filter((parte) => parte.trim() !== ''))
  .pipe(
    z
      .array(
        z.coerce
          .number({ invalid_type_error: 'Los deportes no son válidos.' })
          .int('Los deportes no son válidos.')
          .positive('Los deportes no son válidos.'),
      )
      .max(MAXIMO_DEPORTES_EN_FILTRO, 'Elegiste demasiados deportes.'),
  );

/** CU30 FP pasos 3 a 5 y A1: texto buscado, deportes del filtro y página. */
export const esquemaBusquedaUsuarios = z.object({
  texto: z
    .string({ required_error: 'Escribí el nombre que buscás.' })
    .trim()
    .min(LARGO_MINIMO_BUSQUEDA, `Escribí al menos ${LARGO_MINIMO_BUSQUEDA} letras para buscar.`)
    .max(LARGO_MAXIMO_BUSQUEDA, `Escribí hasta ${LARGO_MAXIMO_BUSQUEDA} letras.`),
  deportes: esquemaDeportesDelFiltro,
  pagina: z.coerce
    .number({ invalid_type_error: 'La página tiene que ser un número.' })
    .int('La página tiene que ser un número entero.')
    .min(1, 'La página empieza en 1.')
    .default(1),
});

export type CriteriosDeBusqueda = z.infer<typeof esquemaBusquedaUsuarios>;

export interface DeporteDto {
  id: number;
  nombre: string;
}

/** CU04 RN1 y A1: información pública del perfil. Nunca incluye el correo. */
export interface PerfilPublicoDto {
  id: string;
  nombre: string;
  fotoUrl: string | null;
  biografia: string | null;
  deportes: DeporteDto[];
  /** Promedio con 2 decimales, o null si todavía no tiene valoraciones. */
  valoracionPromedio: number | null;
  /** Cantidad de actividades archivadas o canceladas en las que participó. El detalle no es público. */
  cantidadActividades: number;
  /** CU04 RN2: el cliente muestra "Editar perfil" solo si es true. */
  esPropio: false;
  /** CU04 v2 y CU06: relación con el usuario de la sesión, para mostrar la opción de amistad que corresponde. */
  amistad: AmistadEnPerfilDto;
}

/**
 * CU04 FP: el perfil propio agrega el correo y la cantidad de valoraciones recibidas. En lugar de la cantidad
 * de actividades muestra el historial, que se pide aparte y paginado.
 */
export interface PerfilPropioDto extends Omit<PerfilPublicoDto, 'esPropio' | 'cantidadActividades' | 'amistad'> {
  email: string;
  cantidadValoraciones: number;
  esPropio: true;
}

export type PerfilDto = PerfilPublicoDto | PerfilPropioDto;

/**
 * CU30 FP paso 7 y RN2: un usuario encontrado, solo con información pública (nunca el correo),
 * y su relación con quien busca (amigos o solicitud pendiente).
 */
export interface UsuarioEncontradoDto {
  id: string;
  nombre: string;
  fotoUrl: string | null;
  deportes: DeporteDto[];
  /** Promedio con 2 decimales, o null si todavía no tiene valoraciones. */
  valoracionPromedio: number | null;
  relacion: RelacionDeAmistad;
}

export interface PaginaDeUsuariosEncontradosDto {
  usuarios: UsuarioEncontradoDto[];
  pagina: number;
  hayMas: boolean;
}

export function aPaginaDeUsuariosEncontradosDto(
  resultado: PaginaDeUsuariosEncontrados,
  pagina: number,
): PaginaDeUsuariosEncontradosDto {
  return { usuarios: resultado.usuarios.map(aUsuarioEncontradoDto), pagina, hayMas: resultado.hayMas };
}

function aUsuarioEncontradoDto(usuario: UsuarioEncontrado): UsuarioEncontradoDto {
  return { ...usuario };
}

export interface ActividadDelHistorialDto {
  id: string;
  nombre: string;
  deporte: string;
  fechaHoraInicio: string;
  estado: EstadoActividad;
}

export interface HistorialDto {
  actividades: ActividadDelHistorialDto[];
  pagina: number;
  hayMas: boolean;
}

function aDeporteDto(deporte: Deporte): DeporteDto {
  return { id: deporte.id, nombre: deporte.nombre };
}

export function aPerfilPublicoDto(
  usuario: Usuario,
  deportes: Deporte[],
  valoraciones: ResumenDeValoraciones,
  cantidadActividades: number,
  amistad: AmistadEnPerfilDto,
): PerfilPublicoDto {
  return {
    id: usuario.id,
    nombre: usuario.nombre,
    fotoUrl: usuario.fotoUrl,
    biografia: usuario.biografia,
    deportes: deportes.map(aDeporteDto),
    valoracionPromedio: valoraciones.promedio,
    cantidadActividades,
    esPropio: false,
    amistad,
  };
}

export function aPerfilPropioDto(usuario: Usuario, deportes: Deporte[], valoraciones: ResumenDeValoraciones): PerfilPropioDto {
  return {
    id: usuario.id,
    nombre: usuario.nombre,
    email: usuario.email,
    fotoUrl: usuario.fotoUrl,
    biografia: usuario.biografia,
    deportes: deportes.map(aDeporteDto),
    valoracionPromedio: valoraciones.promedio,
    cantidadValoraciones: valoraciones.cantidad,
    esPropio: true,
  };
}

function aActividadDelHistorialDto(actividad: ActividadDelHistorial): ActividadDelHistorialDto {
  return {
    id: actividad.id,
    nombre: actividad.nombre,
    deporte: actividad.deporte,
    fechaHoraInicio: actividad.fechaHoraInicio.toISOString(),
    estado: actividad.estado,
  };
}

export function aHistorialDto(paginaDeHistorial: PaginaDeHistorial, pagina: number): HistorialDto {
  return {
    actividades: paginaDeHistorial.actividades.map(aActividadDelHistorialDto),
    pagina,
    hayMas: paginaDeHistorial.hayMas,
  };
}
