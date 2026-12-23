import { z } from 'zod';
import type { Request, Response } from 'express';
import { leerTokenBearer } from '../../comun/middlewares/requiereSesion';
import { validar } from '../../comun/validacion';
import type { PushServicio } from './push.servicio';

const esquemaInstalacion = z.object({ instalacionId: z.string().uuid() });
const esquemaRegistro = z
  .object({ token: z.string().trim().min(1).max(4096), plataforma: z.enum(['android', 'ios']) })
  .refine(
    (datos) => datos.plataforma !== 'ios' || /^(ExponentPushToken|ExpoPushToken)\[[\w-]+\]$/.test(datos.token),
    'El token iOS debe provenir del servicio push de Expo.',
  );

/** CU40 Android: el propietario siempre se toma de la sesión y nunca del cuerpo de la petición. */
export class PushControlador {
  constructor(private readonly servicio: PushServicio) {}

  registrar = async (req: Request, res: Response): Promise<void> => {
    const { instalacionId } = validar(esquemaInstalacion, req.params);
    const { token } = validar(esquemaRegistro, req.body);
    await this.servicio.registrar(req.usuarioId!, leerTokenBearer(req)!, instalacionId, token);
    res.sendStatus(204);
  };

  eliminar = async (req: Request, res: Response): Promise<void> => {
    const { instalacionId } = validar(esquemaInstalacion, req.params);
    await this.servicio.eliminar(req.usuarioId!, leerTokenBearer(req)!, instalacionId);
    res.sendStatus(204);
  };
}
