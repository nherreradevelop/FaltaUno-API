import { z } from 'zod';
import type { Amistad, RelacionDeAmistad } from './amistad.entidad';
import type { AmigoDeLaLista, Pagina, SolicitudDeLaLista, UsuarioDeLaLista } from './amigos.repositorio';

/** CU06 (acordado con el equipo): las listas de amigos y de solicitudes se muestran de a 20. */
export const TAMANO_PAGINA_AMIGOS = 20;

/** POST /api/amigos/solicitudes – CU06 FP paso 2. */
export const esquemaNuevaSolicitud = z.object({
  destinatarioId: z.string({ required_error: 'Indicá a quién le enviás la solicitud.' }).uuid('El usuario no es válido.'),
});

export const esquemaPaginaAmigos = z.object({
  pagina: z.coerce
    .number({ invalid_type_error: 'La página tiene que ser un número.' })
    .int('La página tiene que ser un número entero.')
    .min(1, 'La página empieza en 1.')
    .default(1),
});

export const esquemaIdDeSolicitud = z.string().uuid();
export const esquemaIdDeUsuario = z.string().uuid();

export interface AmigoDto {
  usuario: UsuarioDeLaLista;
  amigosDesde: string;
}

export interface SolicitudDto {
  id: string;
  usuario: UsuarioDeLaLista;
  fechaSolicitud: string;
}

export interface PaginaDeAmigosDto {
  amigos: AmigoDto[];
  pagina: number;
  hayMas: boolean;
}

export interface PaginaDeSolicitudesDto {
  solicitudes: SolicitudDto[];
  pagina: number;
  hayMas: boolean;
}

/** CU39 RN5: cantidad para el indicador de la sección Amigos. */
export interface CantidadDeSolicitudesDto {
  cantidad: number;
}

/**
 * CU04 v2: relación entre el usuario de la sesión y el del perfil que mira.
 * solicitudId viene cuando hay una solicitud pendiente, para poder aceptarla o cancelarla desde el perfil.
 */
export interface AmistadEnPerfilDto {
  relacion: RelacionDeAmistad;
  solicitudId: string | null;
}

export function aAmigoDto(amigo: AmigoDeLaLista): AmigoDto {
  return { usuario: amigo.usuario, amigosDesde: amigo.amigosDesde.toISOString() };
}

export function aSolicitudDto(solicitud: SolicitudDeLaLista): SolicitudDto {
  return { id: solicitud.id, usuario: solicitud.usuario, fechaSolicitud: solicitud.fechaSolicitud.toISOString() };
}

export function aPaginaDeAmigosDto(resultado: Pagina<AmigoDeLaLista>, pagina: number): PaginaDeAmigosDto {
  return { amigos: resultado.elementos.map(aAmigoDto), pagina, hayMas: resultado.hayMas };
}

export function aPaginaDeSolicitudesDto(resultado: Pagina<SolicitudDeLaLista>, pagina: number): PaginaDeSolicitudesDto {
  return { solicitudes: resultado.elementos.map(aSolicitudDto), pagina, hayMas: resultado.hayMas };
}

/** CU04 v2: la relación vista desde usuarioId. Sin fila entre los dos, no hay relación. */
export function aAmistadEnPerfilDto(amistad: Amistad | null, usuarioId: string): AmistadEnPerfilDto {
  if (amistad === null) {
    return { relacion: 'ninguna', solicitudId: null };
  }
  return { relacion: amistad.relacionPara(usuarioId), solicitudId: amistad.estaPendiente() ? amistad.id : null };
}
