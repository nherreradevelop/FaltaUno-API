import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { Contexto } from '../../contexto';
import { AppError, errores } from '../../comun/errores';
import { validar } from '../../comun/validacion';
import { crearRequiereSesion } from '../../comun/middlewares/requiereSesion';
import { esquemaEnviarMensaje, esquemaPaginaMensajes } from '../mensajeria/mensajeria.dto';

export function crearRutasChatActividad(contexto: Contexto): Router {
  const r = Router({ mergeParams: true });
  r.use(crearRequiereSesion(contexto.sesiones));
  const id = z.object({ actividadId: z.string().uuid() });
  const servicio = () => {
    if (!contexto.chatActividad) throw errores.servicioNoDisponible('CHAT_NO_DISPONIBLE', 'El chat no está disponible.');
    return contexto.chatActividad;
  };
  r.get('/', async (req, res) => {
    const { actividadId } = validar(id, req.params);
    const { antesDe, despuesDe } = validar(esquemaPaginaMensajes, req.query);
    res.json(await servicio().historial(req.usuarioId!, actividadId, antesDe, despuesDe));
  });
  r.post('/mensajes', async (req, res) => {
    const { actividadId } = validar(id, req.params);
    const { contenido, idEnvioCliente } = validar(esquemaEnviarMensaje, req.body);
    const resultado = await servicio().enviar(req.usuarioId!, actividadId, contenido, idEnvioCliente);
    res.status(resultado.nuevo ? 201 : 200).json(resultado.mensaje);
  });
  r.use((error: unknown, _req: Request, _res: Response, next: NextFunction) => {
    if (error instanceof AppError) {
      next(error);
      return;
    }
    contexto.logger.error({ evento: 'chat_actividad_persistencia_error' }, 'No se pudo completar la operación del chat.');
    next(errores.servicioNoDisponible('CHAT_NO_DISPONIBLE', 'No pudimos completar la operación. Conservá el texto y reintentá.'));
  });
  return r;
}
