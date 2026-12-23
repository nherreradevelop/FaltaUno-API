import type { Request, Response } from 'express';
import { validar } from '../../comun/validacion';
import { esquemaIdDeSolicitud, esquemaIdDeUsuario, esquemaNuevaSolicitud, esquemaPaginaAmigos } from './amigos.dto';
import type { AmigosServicio } from './amigos.servicio';
import { errores } from '../../comun/errores';

/** HTTP ↔ CU06. requiereSesion ya completó req.usuarioId. */
export class AmigosControlador {
  constructor(private readonly servicio: AmigosServicio) {}

  /** GET /api/amigos – A3 paso 1. */
  listarAmigos = async (req: Request, res: Response): Promise<void> => {
    const { pagina } = validar(esquemaPaginaAmigos, req.query);
    res.json(await this.servicio.listarAmigos(req.usuarioId!, pagina));
  };

  /** DELETE /api/amigos/:usuarioId – A3 paso 5. */
  eliminarAmigo = async (req: Request, res: Response): Promise<void> => {
    const amigoId = esquemaIdDeUsuario.safeParse(req.params.usuarioId);
    if (!amigoId.success) {
      throw errores.noEncontrado('AMISTAD_NO_DISPONIBLE', 'Ya no son amigos.');
    }
    await this.servicio.eliminarAmigo(req.usuarioId!, amigoId.data);
    res.sendStatus(204);
  };

  /** GET /api/amigos/solicitudes/recibidas – A1 y A2 paso 1. */
  listarRecibidas = async (req: Request, res: Response): Promise<void> => {
    const { pagina } = validar(esquemaPaginaAmigos, req.query);
    res.json(await this.servicio.listarRecibidas(req.usuarioId!, pagina));
  };

  /** GET /api/amigos/solicitudes/recibidas/cantidad – CU39 RN5. */
  contarRecibidas = async (req: Request, res: Response): Promise<void> => {
    res.json(await this.servicio.contarRecibidas(req.usuarioId!));
  };

  /** GET /api/amigos/solicitudes/enviadas – A4 paso 1. */
  listarEnviadas = async (req: Request, res: Response): Promise<void> => {
    const { pagina } = validar(esquemaPaginaAmigos, req.query);
    res.json(await this.servicio.listarEnviadas(req.usuarioId!, pagina));
  };

  /** POST /api/amigos/solicitudes – FP. */
  enviarSolicitud = async (req: Request, res: Response): Promise<void> => {
    const { destinatarioId } = validar(esquemaNuevaSolicitud, req.body);
    res.status(201).json(await this.servicio.enviarSolicitud(req.usuarioId!, destinatarioId));
  };

  /** POST /api/amigos/solicitudes/:id/aceptar – A1. */
  aceptarSolicitud = async (req: Request, res: Response): Promise<void> => {
    res.json(await this.servicio.aceptarSolicitud(req.usuarioId!, leerIdDeSolicitud(req)));
  };

  /** POST /api/amigos/solicitudes/:id/rechazar – A2. */
  rechazarSolicitud = async (req: Request, res: Response): Promise<void> => {
    await this.servicio.rechazarSolicitud(req.usuarioId!, leerIdDeSolicitud(req));
    res.sendStatus(204);
  };

  /** DELETE /api/amigos/solicitudes/:id – A4. */
  cancelarSolicitud = async (req: Request, res: Response): Promise<void> => {
    await this.servicio.cancelarSolicitud(req.usuarioId!, leerIdDeSolicitud(req));
    res.sendStatus(204);
  };
}

/** Un id con formato inválido no puede corresponder a ninguna solicitud: se responde como si no existiera. */
function leerIdDeSolicitud(req: Request): string {
  const idValido = esquemaIdDeSolicitud.safeParse(req.params.id);
  if (!idValido.success) {
    throw errores.noEncontrado('SOLICITUD_NO_DISPONIBLE', 'Esta solicitud ya no está disponible.');
  }
  return idValido.data;
}
