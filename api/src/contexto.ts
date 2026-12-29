import type { Redis } from 'ioredis';
import type { Db } from 'mongodb';
import type { Pool } from 'pg';
import type { Config } from './config/env';
import type { Logger } from './infra/logger';
import type { VerificadorGoogle } from './infra/oauth';
import type { EventosDeActividades } from './modulos/actividades/actividades.eventos';
import type { EventosDeAmigos } from './modulos/amigos/amigos.eventos';
import type { SesionesRepositorio } from './modulos/auth/sesiones.repositorio';
import type { NotificacionesServicio } from './modulos/notificaciones/notificaciones.servicio';
import type { PushServicio } from './modulos/notificaciones/push.servicio';
import type { Observable } from './comun/observable';
import type { EventoGasto } from './modulos/gastos/gastos.eventos';
import type { EventoPago } from './modulos/pagos/pagos.eventos';
import type { MensajeriaServicio } from './modulos/mensajeria/mensajeria.servicio';
import type { ChatActividadServicio } from './modulos/chat-actividad/chat-actividad.servicio';

/** Dependencias compartidas que se crean una sola vez al arrancar y se pasan a cada módulo. */
export interface Contexto {
  chatActividad?: ChatActividadServicio;
  mensajeria?: MensajeriaServicio;
  config: Config;
  logger: Logger;
  db: Pool;
  redis: Redis;
  mongo: Db;
  sesiones: SesionesRepositorio;
  verificadorGoogle: VerificadorGoogle;
  /** CU40: los casos de uso que notifican lo usan para crear y avisar notificaciones. */
  notificaciones: NotificacionesServicio;
  pushAndroid?: PushServicio;
  eventosGastos?: Observable<EventoGasto>;
  eventosPagos?: Observable<EventoPago>;
  /** Eventos de dominio de actividades (CU10, CU11 y CU41). Sus observadores se conectan en suscripciones.ts. */
  eventosActividades: EventosDeActividades;
  /** Eventos de dominio de amigos (CU06). Sus observadores se conectan en suscripciones.ts. */
  eventosAmigos: EventosDeAmigos;
}
