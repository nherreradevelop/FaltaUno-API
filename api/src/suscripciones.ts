import type { Logger } from './infra/logger';
import type { EventoMensajeria } from './modulos/mensajeria/mensajeria.eventos';
import type { MensajeriaObservador } from './modulos/mensajeria/mensajeria.observador';
import type { EventoChatActividad } from './modulos/chat-actividad/chat-actividad.servicio';
import type { ChatActividadObservador } from './modulos/chat-actividad/chat-actividad.observador';

/** CU16: avisos posteriores al commit y revocación visible de CU31 y CU12, compartiendo el canal de la sesión. */
export function conectarChatActividad(
  eventos: Observable<EventoChatActividad>,
  observador: Pick<ChatActividadObservador, 'actualizar'>,
  actividades: EventosDeActividades,
  tiempoReal: Pick<TiempoReal, 'emitirAUsuario'>,
): () => void {
  const desconectar = [
    eventos.suscribir((evento) => observador.actualizar(evento)),
    actividades.participanteRemovido.suscribir(({ actividadId, usuarioId }) => {
      tiempoReal.emitirAUsuario(usuarioId, 'chatActividad:actualizada', { actividadId });
    }),
    actividades.participanteAbandono.suscribir(({ actividadId, usuarioId }) => {
      tiempoReal.emitirAUsuario(usuarioId, 'chatActividad:actualizada', { actividadId });
    }),
    actividades.actividadArchivada.suscribir(({ actividadId, participantes }) => {
      for (const usuarioId of participantes) tiempoReal.emitirAUsuario(usuarioId, 'chatActividad:actualizada', { actividadId });
    }),
  ];
  return () => desconectar.forEach((salir) => salir());
}

/** CU07: observadores independientes; una falla push no impide la actualización de las pantallas. */
export function conectarMensajeria(eventos: Observable<EventoMensajeria>, observador: MensajeriaObservador): () => void {
  const vivo = eventos.suscribir((evento) => observador.actualizar(evento));
  const push = eventos.suscribir((evento) => observador.notificarPush(evento));
  return () => {
    vivo();
    push();
  };
}
import type { TiempoReal } from './infra/tiempo-real';
import type { EventosDeActividades, ParticipanteRemovido, ParticipanteUnido } from './modulos/actividades/actividades.eventos';
import type { ActividadesRepositorio } from './modulos/actividades/actividades.repositorio';
import { crearAvisoAlOrganizador, type Notificador } from './modulos/actividades/aviso-al-organizador';
import { crearAvisoDeRemocion, type NotificadorDeRemocion } from './modulos/actividades/aviso-de-remocion';
import { crearAvisoDeAbandono, type NotificadorDeAbandono } from './modulos/actividades/aviso-de-abandono';
import type { Observable } from './comun/observable';
import type { AuditoriaObservador } from './modulos/auditoria/auditoria.observador';
import type { EventoGasto } from './modulos/gastos/gastos.eventos';
import type { GastosNotificacionesObservador } from './modulos/gastos/gastos-notificaciones.observador';
import type { EventoPago } from './modulos/pagos/pagos.eventos';
import type { FinanzasTiempoRealObservador } from './modulos/gastos/finanzas-tiempo-real.observador';
import { crearAvisoDeArchivado, type NotificadorDeArchivado } from './modulos/estados-actividades/aviso-de-archivado';
import type { NotificacionCreada } from './modulos/notificaciones/notificaciones.eventos';
import type { PushServicio } from './modulos/notificaciones/push.servicio';
import { EVENTO_AMIGOS_ACTUALIZADOS, type EventosDeAmigos } from './modulos/amigos/amigos.eventos';
import type { AmigosRepositorio } from './modulos/amigos/amigos.repositorio';
import { crearAvisosDeAmistad, type NotificadorDeAmistad } from './modulos/amigos/avisos-de-amistad';
import type { UsuariosRepositorio } from './modulos/usuarios/usuarios.repositorio';

/** CU40 Android: los envíos se encolan después de guardar el aviso, fuera de las operaciones de dominio. */
export function conectarPushAndroid(eventos: Observable<NotificacionCreada>, push: Pick<PushServicio, 'encolar'>): () => void {
  return eventos.suscribir((evento) => push.encolar(evento));
}

/** Lo que necesitan los observadores. index.ts le pasa el contexto completo. */
interface DependenciasSuscripciones {
  eventosActividades: EventosDeActividades;
  logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  actividades: Pick<ActividadesRepositorio, 'buscarDatosDelAviso'>;
  /** CU40: NotificacionesServicio. null mientras las notificaciones no estén disponibles. */
  notificador: (Notificador & NotificadorDeArchivado & NotificadorDeRemocion & NotificadorDeAbandono) | null;
}

/**
 * Único lugar donde se conectan los eventos de dominio con sus observadores (guía, sección 9).
 * Se llama una vez desde index.ts. Devuelve la función que desuscribe todo (la usan las pruebas).
 */
export function conectarSuscripciones(contexto: DependenciasSuscripciones): () => void {
  const { eventosActividades, logger, actividades, notificador } = contexto;

  const desuscripciones = [
    // CU11: deja rastro de cada incorporación para poder seguir el flujo en los logs
    eventosActividades.participanteUnido.suscribir((evento) => registrarParticipanteUnido(logger, evento)),
    // CU31: deja rastro de cada remoción, sin el motivo (puede tener datos personales, RNF-09)
    eventosActividades.participanteRemovido.suscribir((evento) => registrarParticipanteRemovido(logger, evento)),
  ];

  if (notificador !== null) {
    // CU11 FP paso 9, RN13, RN14 y ER3: avisa al organizador por el CU40
    const avisoAlOrganizador = crearAvisoAlOrganizador({ actividades, notificador, logger });
    desuscripciones.push(eventosActividades.participanteUnido.suscribir(avisoAlOrganizador));
    // CU41 paso 7 y CU32 A1: avisa a los participantes que la actividad se archivó y que pueden valorarse
    desuscripciones.push(eventosActividades.actividadArchivada.suscribir(crearAvisoDeArchivado({ notificador, logger })));
    // CU31 paso 8 y ER2: avisa al participante removido, con el motivo si se indicó
    desuscripciones.push(eventosActividades.participanteRemovido.suscribir(crearAvisoDeRemocion({ notificador, logger })));
    // CU12 paso 10: avisa al organizador que alguien salió
    desuscripciones.push(
      eventosActividades.participanteAbandono.suscribir(crearAvisoDeAbandono({ actividades, notificador, logger })),
    );
  }

  return () => desuscripciones.forEach((desuscribir) => desuscribir());
}

function registrarParticipanteUnido(logger: Pick<Logger, 'info'>, evento: ParticipanteUnido): void {
  logger.info({ evento: 'participante_unido', ...evento }, 'Un usuario se unió a una actividad');
}

function registrarParticipanteRemovido(logger: Pick<Logger, 'info'>, evento: ParticipanteRemovido): void {
  const { actividadId, usuarioId, cuposLiberados } = evento;
  logger.info(
    { evento: 'participante_removido', actividadId, usuarioId, cuposLiberados, conMotivo: evento.motivo !== null },
    'El organizador removió a un participante',
  );
}

/** CU10 → CU08: cada cliente vuelve a consultar con su sesión y filtros, sin difundir la actividad completa. */
export function conectarActualizacionesDeActividades(
  eventos: Pick<EventosDeActividades, 'actividadCreada'>,
  avisador: Pick<TiempoReal, 'emitirATodos'>,
): () => void {
  return eventos.actividadCreada.suscribir(({ actividadId }) => {
    avisador.emitirATodos('actividades:actualizadas', { actividadId });
  });
}

/** Comparte la invalidación de vistas de gastos y pagos, sin convertirla en una notificación CU40. */
export function conectarActualizacionesFinancieras(
  gastos: Observable<EventoGasto>,
  pagos: Observable<EventoPago>,
  participantes: Pick<EventosDeActividades, 'gastosRecalculados'>,
  observador: FinanzasTiempoRealObservador,
): () => void {
  const alCambiar = (evento: { actividadId: string }) => observador.actualizar(evento);
  const desconectarGastos = gastos.suscribir(alCambiar);
  const desconectarPagos = pagos.suscribir(alCambiar);
  const desconectarRecalculos = participantes.gastosRecalculados.suscribir(alCambiar);
  return () => {
    desconectarGastos();
    desconectarPagos();
    desconectarRecalculos();
  };
}

/** CU23-CU25: auditoría y avisos de gastos. Devuelve la limpieza de listeners y del reintento de auditoría. */
export function conectarSuscripcionesDeGastos(
  eventos: Observable<EventoGasto>,
  auditoria: AuditoriaObservador,
  logger: Logger,
  notificaciones?: Pick<GastosNotificacionesObservador, 'entregar'>,
): () => void {
  let migracionAdvertida = false;
  let migracionNotificacionesAdvertida = false;
  async function entregar() {
    try {
      await auditoria.entregar();
    } catch (error) {
      // Permite desplegar el código antes de aplicar la migración 005, sin una advertencia por intervalo.
      if ((error as { code?: string }).code === '42P01') {
        if (!migracionAdvertida)
          logger.warn({ evento: 'gastos_migracion_pendiente' }, 'Aplicar migración 005 para habilitar gastos y auditoría.');
        migracionAdvertida = true;
      } else
        logger.error({ evento: 'auditoria_entrega_fallida', err: error }, 'Se reintentará la entrega de auditoría de gastos.');
    }
  }
  async function entregarNotificaciones() {
    if (!notificaciones) return;
    try {
      await notificaciones.entregar();
    } catch (error) {
      if ((error as { code?: string }).code === '42P01') {
        if (!migracionNotificacionesAdvertida)
          logger.warn(
            { evento: 'notificaciones_gastos_migracion_pendiente' },
            'Aplicar migración 006 para habilitar notificaciones de gastos.',
          );
        migracionNotificacionesAdvertida = true;
      } else
        logger.error(
          { evento: 'notificaciones_gastos_entrega_fallida', err: error },
          'Se reintentará la entrega de los avisos de gastos.',
        );
    }
  }
  const desuscribir = eventos.suscribir(entregar);
  const desuscribirNotificaciones = eventos.suscribir(entregarNotificaciones);
  const temporizador = setInterval(() => {
    void entregar();
    void entregarNotificaciones();
  }, 15_000);
  temporizador.unref();
  void entregar();
  void entregarNotificaciones();
  return () => {
    desuscribir();
    desuscribirNotificaciones();
    clearInterval(temporizador);
  };
}

/** Lo que necesitan los observadores de CU06. */
interface DependenciasSuscripcionesDeAmigos {
  usuarios: Pick<UsuariosRepositorio, 'buscarPorId'>;
  solicitudes: Pick<AmigosRepositorio, 'buscarPorId'>;
  notificador: NotificadorDeAmistad;
  avisador: Pick<TiempoReal, 'emitirAUsuario'>;
  logger: Pick<Logger, 'warn' | 'error'>;
}

/**
 * CU06: avisos del CU40 (FP paso 5, A1 paso 6 y retiro en A4 v3) y actualización en vivo de la pantalla Amigos y su indicador
 * en los dispositivos del otro usuario. Devuelve la función que desuscribe todo.
 */
export function conectarSuscripcionesDeAmigos(
  eventos: EventosDeAmigos,
  dependencias: DependenciasSuscripcionesDeAmigos,
): () => void {
  const { usuarios, solicitudes, notificador, avisador, logger } = dependencias;
  const avisos = crearAvisosDeAmistad({ usuarios, solicitudes, notificador, logger });

  const desuscripciones = [
    eventos.solicitudEnviada.suscribir(avisos.alEnviarSolicitud),
    eventos.solicitudAceptada.suscribir(avisos.alAceptarSolicitud),
    eventos.solicitudCancelada.suscribir(avisos.alCancelarSolicitud),
    // Sin datos: cada cliente vuelve a consultar con su sesión (igual que actividades:actualizadas)
    eventos.amistadCambiada.suscribir(({ otroUsuarioId }) =>
      avisador.emitirAUsuario(otroUsuarioId, EVENTO_AMIGOS_ACTUALIZADOS, {}),
    ),
  ];
  return () => desuscripciones.forEach((desuscribir) => desuscribir());
}
