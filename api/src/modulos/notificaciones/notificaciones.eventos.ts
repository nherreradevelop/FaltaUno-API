import type { NotificacionDto } from './notificaciones.dto';

/** CU40: se emite solo después de persistir el aviso. El observador push no cambia el resultado original. */
export interface NotificacionCreada {
  usuarioId: string;
  notificacion: NotificacionDto;
}
