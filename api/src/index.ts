import { iniciarRetencionPagos } from './modulos/pagos/pagos-retencion';
import { AccesoChatPostgres } from './modulos/chat-actividad/acceso-chat.repositorio';
import { ChatActividadRepositorio } from './modulos/chat-actividad/chat-actividad.repositorio';
import { ChatActividadServicio, type EventoChatActividad } from './modulos/chat-actividad/chat-actividad.servicio';
import { ChatActividadObservador } from './modulos/chat-actividad/chat-actividad.observador';
import { RetencionChatActividad } from './modulos/chat-actividad/chat-actividad.retencion';
import { MensajeriaRepositorio } from './modulos/mensajeria/mensajeria.repositorio';
import { UsuariosChatRepositorio } from './modulos/mensajeria/usuarios-chat.repositorio';
import { MensajeriaServicio } from './modulos/mensajeria/mensajeria.servicio';
import { MensajeriaObservador } from './modulos/mensajeria/mensajeria.observador';
import type { EventoMensajeria } from './modulos/mensajeria/mensajeria.eventos';
import { conectarChatActividad, conectarMensajeria } from './suscripciones';
import { createServer } from 'node:http';
import { crearApp } from './app';
import { leerConfig } from './config/env';
import type { Contexto } from './contexto';
import { logger } from './infra/logger';
import { crearClienteMongo } from './infra/mongo';
import { VerificadorGoogle } from './infra/oauth';
import { crearPoolPostgres } from './infra/postgres';
import { crearClienteRedis } from './infra/redis';
import { TiempoReal } from './infra/tiempo-real';
import { crearEventosDeActividades } from './modulos/actividades/actividades.eventos';
import { ActividadesRepositorio } from './modulos/actividades/actividades.repositorio';
import { AmigosRepositorio } from './modulos/amigos/amigos.repositorio';
import { crearEventosDeAmigos } from './modulos/amigos/amigos.eventos';
import { UsuariosRepositorio } from './modulos/usuarios/usuarios.repositorio';
import { SesionesRepositorio } from './modulos/auth/sesiones.repositorio';
import { NotificacionesRepositorio } from './modulos/notificaciones/notificaciones.repositorio';
import { DIAS_DE_RETENCION, NotificacionesServicio } from './modulos/notificaciones/notificaciones.servicio';
import { Observable } from './comun/observable';
import { Fcm } from './infra/fcm';
import { PushMovil } from './infra/push-movil';
import { PushRepositorio } from './modulos/notificaciones/push.repositorio';
import { PushServicio } from './modulos/notificaciones/push.servicio';
import type { NotificacionCreada } from './modulos/notificaciones/notificaciones.eventos';
import type { EventoGasto } from './modulos/gastos/gastos.eventos';
import { AuditoriaObservador } from './modulos/auditoria/auditoria.observador';
import {
  conectarSuscripciones,
  conectarSuscripcionesDeGastos,
  conectarActualizacionesFinancieras,
  conectarActualizacionesDeActividades,
  conectarPushAndroid,
  conectarSuscripcionesDeAmigos,
} from './suscripciones';
import { GastosNotificacionesObservador } from './modulos/gastos/gastos-notificaciones.observador';
import type { EventoPago } from './modulos/pagos/pagos.eventos';
import { FinanzasTiempoRealObservador } from './modulos/gastos/finanzas-tiempo-real.observador';
import { FinanzasTiempoRealRepositorio } from './modulos/gastos/finanzas-tiempo-real.repositorio';
import { crearEstadosActividadesServicio } from './modulos/estados-actividades/crear-estados-actividades';
import { iniciarTareasDeEstado } from './modulos/estados-actividades/estados-actividades.tareas';

/** Arranque: lee la configuración, abre las conexiones, arma el contexto, conecta las suscripciones y levanta el servidor. */
function iniciar(): void {
  const config = leerConfig();
  const db = crearPoolPostgres(config.POSTGRES_URL);
  const redis = crearClienteRedis(config.REDIS_URL);
  const mongo = crearClienteMongo(config.MONGO_URL, config.MONGO_DB);

  // Sin estos listeners, una caída de la base o de Redis tira abajo el proceso
  db.on('error', (error) =>
    logger.error({ evento: 'postgres_error', err: error }, 'Error en una conexión inactiva de PostgreSQL'),
  );
  redis.on('error', (error) => logger.error({ evento: 'redis_error', err: error }, 'Error de conexión con Redis'));

  const sesiones = new SesionesRepositorio(redis, config.SESION_DIAS);
  const eventosGastos = new Observable<EventoGasto>((error, evento) =>
    logger.error({ err: error, evento }, 'Falló un observador de gastos.'),
  );
  const eventosPagos = new Observable<EventoPago>((error, evento) =>
    logger.error({ err: error, evento }, 'Falló un observador de pagos.'),
  );

  // El servidor HTTP se crea antes que la app: Socket.IO (CU40 A3) comparte el puerto de la API
  const servidor = createServer();
  const tiempoReal = TiempoReal.iniciar(servidor, { origenes: config.CORS_ORIGENES, sesiones, logger });

  const repositorioNotificaciones = new NotificacionesRepositorio(mongo.db);
  // Si MongoDB no está disponible al arrancar, la API sigue: se reintenta en el próximo arranque
  repositorioNotificaciones
    .crearIndices(DIAS_DE_RETENCION)
    .catch((error: unknown) =>
      logger.error({ evento: 'mongo_indices', err: error }, 'No se pudieron crear los índices de notificaciones'),
    );

  const notificacionesCreadas = new Observable<NotificacionCreada>(() =>
    logger.error({ evento: 'push_encolado_error' }, 'No se pudo encolar una notificación Android.'),
  );
  // CU20 RN2 y RN3: los avisos de una actividad silenciada no se crean ni se envían por push
  const silencios = new ActividadesRepositorio(db);
  const notificaciones = new NotificacionesServicio(
    repositorioNotificaciones,
    tiempoReal,
    undefined,
    notificacionesCreadas,
    silencios,
  );
  let pushAndroid: PushServicio | undefined;
  {
    const dispositivos = new PushRepositorio(mongo.db);
    pushAndroid = new PushServicio(
      dispositivos,
      sesiones,
      new PushMovil(
        config.FCM_PROYECTO_ID && config.FCM_CREDENCIALES_ARCHIVO
          ? new Fcm(config.FCM_PROYECTO_ID, config.FCM_CREDENCIALES_ARCHIVO)
          : undefined,
      ),
      logger,
      silencios,
    );
    const desconectarPush = conectarPushAndroid(notificacionesCreadas, pushAndroid);
    const detenerPush = pushAndroid.iniciar();
    dispositivos.crearIndices().catch(() => logger.error({ evento: 'push_indices_error' }, 'No se pudieron crear índices push.'));
    const detener = () => {
      desconectarPush();
      detenerPush();
    };
    servidor.once('close', detener);
    process.once('SIGTERM', detener);
    process.once('SIGINT', detener);
  }
  const eventosActividades = crearEventosDeActividades(logger);
  const desconectarFinanzas = conectarActualizacionesFinancieras(
    eventosGastos,
    eventosPagos,
    eventosActividades,
    new FinanzasTiempoRealObservador(new FinanzasTiempoRealRepositorio(db), tiempoReal),
  );
  const desconectarGastos = conectarSuscripcionesDeGastos(
    eventosGastos,
    new AuditoriaObservador(db, mongo.db),
    logger,
    new GastosNotificacionesObservador(db, notificaciones),
  );

  const detenerRetencion = iniciarRetencionPagos(db, logger);
  const repositorioMensajeria = new MensajeriaRepositorio(mongo.db);
  void repositorioMensajeria
    .crearIndices()
    .catch(() => logger.error({ evento: 'mensajeria_indices' }, 'No se pudieron crear los índices de mensajería.'));
  const eventosMensajeria = new Observable<EventoMensajeria>(() =>
    logger.error({ evento: 'mensajeria_aviso' }, 'No se pudo entregar un aviso de mensajería. El mensaje se conserva.'),
  );
  const mensajeria = new MensajeriaServicio(
    repositorioMensajeria,
    new UsuariosChatRepositorio(db),
    eventosMensajeria,
    config.MENSAJERIA_MAX_CARACTERES,
  );
  const desconectarMensajeria = conectarMensajeria(eventosMensajeria, new MensajeriaObservador(tiempoReal, pushAndroid));
  servidor.once('close', desconectarMensajeria);
  process.once('SIGTERM', desconectarMensajeria);
  process.once('SIGINT', desconectarMensajeria);

  const contexto: Contexto = {
    config,
    mensajeria,
    logger,
    db,
    redis,
    mongo: mongo.db,
    sesiones,
    eventosGastos,
    eventosPagos,
    verificadorGoogle: new VerificadorGoogle(config.GOOGLE_CLIENT_IDS, logger),
    notificaciones,
    pushAndroid,
    eventosActividades,
    eventosAmigos: crearEventosDeAmigos(logger),
  };
  const accesoChat = new AccesoChatPostgres(db);
  const repositorioChat = new ChatActividadRepositorio(mongo.db);
  void repositorioChat
    .crearIndices()
    .catch(() => logger.error({ evento: 'chat_actividad_indices' }, 'No se pudieron crear los índices del chat grupal.'));
  const eventosChat = new Observable<EventoChatActividad>(() =>
    logger.error({ evento: 'chat_actividad_aviso_error' }, 'No se pudo avisar del nuevo mensaje. El mensaje se conserva.'),
  );
  const observadorChat = new ChatActividadObservador(accesoChat, tiempoReal, logger, pushAndroid, silencios);
  const desconectarChat = conectarChatActividad(eventosChat, observadorChat, contexto.eventosActividades, tiempoReal);
  contexto.chatActividad = new ChatActividadServicio(
    accesoChat,
    repositorioChat,
    new UsuariosChatRepositorio(db),
    eventosChat,
    config.MENSAJERIA_MAX_CARACTERES,
    config.CHAT_ACTIVIDAD_RETENCION_MESES,
  );
  servidor.once('close', desconectarChat);
  const detenerRetencionChat = new RetencionChatActividad(
    db,
    repositorioChat,
    config.CHAT_ACTIVIDAD_RETENCION_MESES,
    logger,
  ).iniciar();
  servidor.once('close', detenerRetencionChat);
  process.once('SIGTERM', detenerRetencionChat);
  process.once('SIGINT', detenerRetencionChat);
  process.once('SIGTERM', desconectarChat);
  process.once('SIGINT', desconectarChat);
  const desconectarActividades = conectarActualizacionesDeActividades(contexto.eventosActividades, tiempoReal);
  servidor.once('close', desconectarActividades);
  process.once('SIGTERM', desconectarActividades);
  process.once('SIGINT', desconectarActividades);
  // Las suscripciones viven lo mismo que el proceso: no hace falta desuscribirlas al apagar
  conectarSuscripciones({
    eventosActividades: contexto.eventosActividades,
    logger,
    actividades: new ActividadesRepositorio(db),
    // CU11 paso 9: avisa al organizador por el CU40
    notificador: contexto.notificaciones,
  });
  // CU06: avisos de solicitudes de amistad y actualización en vivo de Amigos
  conectarSuscripcionesDeAmigos(contexto.eventosAmigos, {
    usuarios: new UsuariosRepositorio(db),
    solicitudes: new AmigosRepositorio(db),
    notificador: contexto.notificaciones,
    avisador: tiempoReal,
    logger,
  });

  // CU41: tareas programadas de inicio (cada 10 minutos) y archivado (23:55) de actividades.
  // Van después de conectar las suscripciones, para que el aviso de archivado ya esté escuchando.
  const estadosActividades = crearEstadosActividadesServicio(db, contexto.eventosActividades, logger);
  const detenerTareasDeEstado = iniciarTareasDeEstado(estadosActividades, logger);
  servidor.once('close', detenerTareasDeEstado);
  process.once('SIGTERM', detenerTareasDeEstado);
  process.once('SIGINT', detenerTareasDeEstado);

  servidor.once('close', detenerRetencion);
  process.once('SIGTERM', detenerRetencion);
  process.once('SIGINT', detenerRetencion);
  servidor.on('request', crearApp(contexto));
  servidor.once('close', desconectarGastos);
  servidor.once('close', desconectarFinanzas);
  process.once('SIGTERM', desconectarFinanzas);
  process.once('SIGINT', desconectarFinanzas);
  process.once('SIGTERM', desconectarGastos);
  process.once('SIGINT', desconectarGastos);
  servidor.listen(config.PUERTO, () => {
    logger.info(
      { evento: 'api_iniciada', puerto: config.PUERTO },
      `API escuchando en el puerto ${config.PUERTO} (docs en /api/docs)`,
    );
  });
}

iniciar();
