import { Router } from 'express';
import { limitarIntentos, porUsuarioDeLaSesion } from '../../comun/middlewares/limitarIntentos';
import { crearRequiereSesion } from '../../comun/middlewares/requiereSesion';
import type { Contexto } from '../../contexto';
import { enTransaccion } from '../../infra/postgres';
import { UsuariosRepositorio } from '../usuarios/usuarios.repositorio';
import { AmigosControlador } from './amigos.controlador';
import { AmigosRepositorio } from './amigos.repositorio';
import { AmigosServicio } from './amigos.servicio';

/** RNF-11 (acordado con el equipo): cada usuario puede enviar hasta 20 solicitudes de amistad por hora. */
export const LIMITE_SOLICITUDES_DE_AMISTAD = { maximo: 20, ventanaEnMinutos: 60 };

/** CU06 – Gestionar lista de amigos, montado en /api/amigos. Todas las rutas requieren sesión (precondición 1). */
export function crearRutasAmigos(contexto: Contexto): Router {
  const servicio = new AmigosServicio({
    amigos: new AmigosRepositorio(contexto.db),
    transaccion: (operacion) => enTransaccion(contexto.db, (tx) => operacion(new AmigosRepositorio(tx))),
    usuarios: new UsuariosRepositorio(contexto.db),
    eventos: contexto.eventosAmigos,
    logger: contexto.logger,
  });
  const controlador = new AmigosControlador(servicio);
  const limitarSolicitudes = limitarIntentos(contexto.redis, 'solicitudes-amistad', LIMITE_SOLICITUDES_DE_AMISTAD, {
    identificar: porUsuarioDeLaSesion,
    mensaje: 'Enviaste muchas solicitudes de amistad. Esperá un rato y probá de nuevo.',
  });

  const rutas = Router();
  rutas.use(crearRequiereSesion(contexto.sesiones));
  rutas.get('/', controlador.listarAmigos);
  rutas.get('/solicitudes/recibidas', controlador.listarRecibidas);
  rutas.get('/solicitudes/recibidas/cantidad', controlador.contarRecibidas);
  rutas.get('/solicitudes/enviadas', controlador.listarEnviadas);
  rutas.post('/solicitudes', limitarSolicitudes, controlador.enviarSolicitud);
  rutas.post('/solicitudes/:id/aceptar', controlador.aceptarSolicitud);
  rutas.post('/solicitudes/:id/rechazar', controlador.rechazarSolicitud);
  rutas.delete('/solicitudes/:id', controlador.cancelarSolicitud);
  rutas.delete('/:usuarioId', controlador.eliminarAmigo);
  return rutas;
}
