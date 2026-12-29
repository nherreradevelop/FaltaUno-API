/**
 * Avisos que generan los demás casos de uso (CU40 RN1). Cada tipo lo crea su caso de uso cuando exista:
 * Pendiente: CU12, CU13, CU17, CU21, CU29, CU32, CU36 y CU38.
 */
export const TIPOS_NOTIFICACION = [
  'mensajeActividad', // CU16: transporte push, sin persistencia en campana, igual que CU07.
  'mensajePrivado', // CU07: solo transporte push; nunca se persiste en la campana.
  'gastoRegistrado', // CU23 – Pagador y usuarios del reparto
  'gastoEditado', // CU24 – Solo pagador y reparto nuevos, según alcance acordado
  'gastoEliminado', // CU25 – Personas involucradas en el gasto eliminado
  'solicitudAmistadRecibida', // CU06 FP paso 5 – Gestionar lista de amigos
  'solicitudAmistadAceptada', // CU06 A1 paso 6
  'invitacionRecibida', // Pendiente: CU17 – Invitar a una actividad
  'participanteUnido', // CU11 – Unirse a una actividad (aviso al organizador)
  'participanteAbandono', // Pendiente: CU12 – Abandonar una actividad (aviso al organizador)
  'actividadCancelada', // Pendiente: CU13 – Cancelar una actividad
  'actividadEditada', // Pendiente: CU29 – Editar una actividad
  'actividadArchivada', // CU41 paso 7 y CU32 A1 – archivado automático; Pendiente: CU32 – archivado manual
  'participanteRemovido', // CU31 – Remover a un participante (aviso al removido)
  'valoracionPendiente', // Pendiente: CU21 – Valorar participantes
  'sugerenciaParticipantes', // Pendiente: CU36 – Falta Uno
  'invitadoSeUnio', // Pendiente: CU38 – Invitar al sistema
] as const;

export type TipoNotificacion = (typeof TIPOS_NOTIFICACION)[number];

/** A dónde lleva la notificación al seleccionarla (CU40 FP paso 7). Solo destinos que ya tienen pantalla. */
export type DestinoNotificacion =
  | { tipo: 'actividad'; id: string }
  | { tipo: 'usuario'; id: string }
  | { tipo: 'conversacion'; id: string }
  /** CU06 v2: pestaña de solicitudes de amistad recibidas de la pantalla Amigos. */
  | { tipo: 'solicitudesAmistad' };

/** CU40: un aviso para un usuario. Se guarda en MongoDB (RN8). */
export class Notificacion {
  constructor(
    readonly id: string,
    readonly usuarioId: string,
    readonly tipo: TipoNotificacion,
    /** Texto ya armado por el caso de uso que la generó, sin datos sensibles (RN7). */
    readonly texto: string,
    readonly destino: DestinoNotificacion | null,
    readonly leida: boolean,
    readonly creadaEn: Date,
  ) {}

  /** RN6: cada usuario ve únicamente sus propias notificaciones. */
  perteneceA(usuarioId: string): boolean {
    return this.usuarioId === usuarioId;
  }
}
