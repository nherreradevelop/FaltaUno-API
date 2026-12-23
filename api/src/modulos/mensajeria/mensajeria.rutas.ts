import { Router, type Request, type Response, type NextFunction } from 'express';
import { AppError, errores } from '../../comun/errores';
import { crearRequiereSesion } from '../../comun/middlewares/requiereSesion';
import type { Contexto } from '../../contexto';
import { MensajeriaControlador } from './mensajeria.controlador';

/** CU07: todas las operaciones privadas requieren sesión vigente. */
export function crearRutasMensajeria(contexto: Contexto): Router {
  const r = Router();
  r.use(crearRequiereSesion(contexto.sesiones));
  if (!contexto.mensajeria) return r;
  const c = new MensajeriaControlador(contexto.mensajeria);
  r.get('/', c.listar);
  r.get('/no-leidas', c.contar);
  r.get('/con-usuario/:usuarioId', c.abrir);
  r.post('/con-usuario/:usuarioId/mensajes', c.enviar);
  r.get('/:id/mensajes', c.historial);
  r.put('/:id/lectura', c.leer);
  // RNF-18/RNF-09: algunos errores del driver incluyen el documento rechazado; nunca enviarlo al logger global.
  r.use((error: unknown, _req: Request, _res: Response, next: NextFunction) => {
    if (error instanceof AppError) {
      next(error);
      return;
    }
    contexto.logger.error(
      { evento: 'mensajeria_persistencia_error', codigo: (error as { code?: number })?.code },
      'No se pudo completar una operación de mensajería.',
    );
    next(errores.servicioNoDisponible('MENSAJERIA_NO_DISPONIBLE', 'No pudimos completar la operación. Reintentá en un momento.'));
  });
  return r;
}
