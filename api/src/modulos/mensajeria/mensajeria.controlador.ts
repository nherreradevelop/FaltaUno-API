import type { Request, Response } from 'express';
import { validar } from '../../comun/validacion';
import {
  esquemaConversacion,
  esquemaEnviarMensaje,
  esquemaLectura,
  esquemaPaginaConversaciones,
  esquemaPaginaMensajes,
  esquemaUsuarioChat,
} from './mensajeria.dto';
import type { MensajeriaServicio } from './mensajeria.servicio';

/** CU07: adaptador HTTP, sin reglas de negocio. */
export class MensajeriaControlador {
  constructor(private readonly servicio: MensajeriaServicio) {}
  listar = async (req: Request, res: Response): Promise<void> => {
    res.json(await this.servicio.listar(req.usuarioId!, validar(esquemaPaginaConversaciones, req.query).cursor));
  };
  abrir = async (req: Request, res: Response): Promise<void> => {
    res.json(await this.servicio.abrir(req.usuarioId!, validar(esquemaUsuarioChat, req.params).usuarioId));
  };
  historial = async (req: Request, res: Response): Promise<void> => {
    const pagina = validar(esquemaPaginaMensajes, req.query);
    res.json(
      await this.servicio.historial(
        req.usuarioId!,
        validar(esquemaConversacion, req.params).id,
        pagina.antesDe,
        pagina.despuesDe,
      ),
    );
  };
  enviar = async (req: Request, res: Response): Promise<void> => {
    const { contenido, idEnvioCliente } = validar(esquemaEnviarMensaje, req.body);
    const resultado = await this.servicio.enviar(
      req.usuarioId!,
      validar(esquemaUsuarioChat, req.params).usuarioId,
      contenido,
      idEnvioCliente,
    );
    res.status(resultado.nuevo ? 201 : 200).json(resultado.mensaje);
  };
  contar = async (req: Request, res: Response): Promise<void> => {
    res.json(await this.servicio.contarNoLeidas(req.usuarioId!));
  };
  leer = async (req: Request, res: Response): Promise<void> => {
    res.json(
      await this.servicio.leer(
        req.usuarioId!,
        validar(esquemaConversacion, req.params).id,
        validar(esquemaLectura, req.body).hasta,
      ),
    );
  };
}
