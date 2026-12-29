import express, { Router, type Request, type Response } from 'express';
import { errores } from '../../comun/errores';
import { crearRequiereSesion } from '../../comun/middlewares/requiereSesion';
import { validar } from '../../comun/validacion';
import type { Contexto } from '../../contexto';
import { esquemaIdGasto } from '../gastos/gastos.dto';
import { GastosRepositorio } from '../gastos/gastos.repositorio';
import { MAXIMO_BYTES_COMPROBANTE } from './comprobante.entidad';
import { ComprobantesRepositorio } from './comprobantes.repositorio';
import { ComprobantesServicio } from './comprobantes.servicio';

/** CU23 RN11 y CU26 RN8: el archivo va como cuerpo de la petición, sin formularios multipart. */
export function crearRutasComprobantes(contexto: Contexto): Router {
  const servicio = new ComprobantesServicio({
    comprobantes: new ComprobantesRepositorio(contexto.db),
    gastos: new GastosRepositorio(contexto.db),
  });
  const rutas = Router({ mergeParams: true });
  rutas.use(crearRequiereSesion(contexto.sesiones));
  // El margen deja que la entidad responda con el mensaje del límite en lugar de un error genérico
  const leerArchivo = express.raw({
    type: ['image/*', 'application/pdf', 'application/octet-stream'],
    limit: MAXIMO_BYTES_COMPROBANTE * 2,
  });
  rutas.post('/', leerArchivo, async (req: Request, res: Response) => {
    if (!Buffer.isBuffer(req.body)) throw errores.validacion({ comprobante: 'Elegí un archivo para adjuntar.' });
    res.status(201).json(await servicio.subir(req.usuarioId!, validar(esquemaIdGasto, req.params.actividadId), req.body));
  });
  rutas.get('/:comprobanteId', async (req: Request, res: Response) => {
    const { tipo, contenido } = await servicio.ver(
      req.usuarioId!,
      validar(esquemaIdGasto, req.params.actividadId),
      validar(esquemaIdGasto, req.params.comprobanteId),
    );
    res.setHeader('Content-Type', tipo);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(contenido);
  });
  return rutas;
}
