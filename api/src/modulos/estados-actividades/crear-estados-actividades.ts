import type { Pool } from 'pg';
import { enTransaccion } from '../../infra/postgres';
import type { Logger } from '../../infra/logger';
import type { EventosDeActividades } from '../actividades/actividades.eventos';
import { EstadosActividadesRepositorio } from './estados-actividades.repositorio';
import { EstadosActividadesServicio } from './estados-actividades.servicio';

/**
 * Arma el servicio del CU41 con sus conexiones. Lo usan index.ts (tareas programadas) y las rutas de
 * actividades (inicio a demanda al consultar una actividad). No guarda estado, así que tener dos instancias no cambia nada.
 */
export function crearEstadosActividadesServicio(
  db: Pool,
  eventos: Pick<EventosDeActividades, 'actividadArchivada'>,
  logger: Logger,
): EstadosActividadesServicio {
  return new EstadosActividadesServicio({
    repositorio: new EstadosActividadesRepositorio(db),
    enTransaccion: (operacion) => enTransaccion(db, (cliente) => operacion(new EstadosActividadesRepositorio(cliente))),
    eventos,
    logger,
  });
}
