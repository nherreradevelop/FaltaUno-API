import { z } from 'zod';
import type { Mensaje } from './mensaje.entidad';

export const CONVERSACIONES_POR_PAGINA = 10;
export const MENSAJES_POR_PAGINA = 20;
export const MAX_CARACTERES_MENSAJE = 2200;
export const esquemaUsuarioChat = z.object({ usuarioId: z.string().uuid() });
export const esquemaConversacion = z.object({ id: z.string().uuid() });
export const esquemaPaginaConversaciones = z.object({
  cursor: z
    .string()
    .max(200)
    .regex(/^\d{4}-\d\d-\d\dT[\d:.]+Z\|[0-9a-f-]{36}$/i)
    .optional(),
});
export const esquemaPaginaMensajes = z
  .object({
    antesDe: z.coerce.number().int().positive().safe().optional(),
    despuesDe: z.coerce.number().int().nonnegative().safe().optional(),
  })
  .refine((datos) => datos.antesDe === undefined || datos.despuesDe === undefined, 'Usá un solo cursor.');
export const esquemaEnviarMensaje = z.object({
  contenido: z.string().refine((texto) => texto.trim().length > 0, 'Escribí un mensaje.'),
  idEnvioCliente: z.string().uuid(),
});
export const esquemaLectura = z.object({ hasta: z.number().int().nonnegative().safe() });

export interface MensajeDto {
  id: string;
  conversacionId: string;
  esPropio: boolean;
  contenido: string;
  secuencia: number;
  enviadoEn: string;
  venceEn: string;
}
export interface InterlocutorDto {
  id: string | null;
  nombre: string;
  fotoUrl: string | null;
}
export interface ConversacionDto {
  id: string | null;
  interlocutor: InterlocutorDto;
  soloLectura: boolean;
  sinLeer: boolean;
  ultimoMensaje: MensajeDto | null;
  maxCaracteres: number;
}

/** RN1: el DTO no expone identificadores de la cuenta eliminada. */
export function aMensajeDto(mensaje: Mensaje, usuarioId: string): MensajeDto {
  return {
    id: mensaje.id,
    conversacionId: mensaje.conversacionId,
    esPropio: mensaje.emisorId === usuarioId,
    contenido: mensaje.contenido,
    secuencia: mensaje.secuencia,
    enviadoEn: mensaje.enviadoEn.toISOString(),
    venceEn: mensaje.venceEn.toISOString(),
  };
}
