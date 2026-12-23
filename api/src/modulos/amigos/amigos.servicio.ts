import { AppError, errores } from '../../comun/errores';
import type { Logger } from '../../infra/logger';
import type { UsuariosRepositorio } from '../usuarios/usuarios.repositorio';
import { perfilNoDisponible } from '../usuarios/usuarios.servicio';
import type { Amistad } from './amistad.entidad';
import {
  aPaginaDeAmigosDto,
  aPaginaDeSolicitudesDto,
  TAMANO_PAGINA_AMIGOS,
  type AmigoDto,
  type CantidadDeSolicitudesDto,
  type PaginaDeAmigosDto,
  type PaginaDeSolicitudesDto,
  type SolicitudDto,
} from './amigos.dto';
import type { EventosDeAmigos } from './amigos.eventos';
import type { AmigosRepositorio } from './amigos.repositorio';

type RepositorioEnTransaccion = Pick<AmigosRepositorio, 'bloquearPorId' | 'aceptar' | 'eliminar'>;

/** Solo lo que usa este servicio: permite probarlo con dobles en memoria. */
export interface DependenciasAmigos {
  amigos: Pick<
    AmigosRepositorio,
    | 'buscarEntre'
    | 'crearSolicitud'
    | 'eliminarAmistad'
    | 'listarAmigos'
    | 'listarRecibidas'
    | 'listarEnviadas'
    | 'contarRecibidas'
  >;
  /** RNF-14: aceptar, rechazar y cancelar bloquean la solicitud dentro de una transacción. */
  transaccion: <T>(operacion: (repositorio: RepositorioEnTransaccion) => Promise<T>) => Promise<T>;
  usuarios: Pick<UsuariosRepositorio, 'buscarPorId'>;
  eventos: Pick<EventosDeAmigos, 'solicitudEnviada' | 'solicitudAceptada' | 'solicitudCancelada' | 'amistadCambiada'>;
  logger: Pick<Logger, 'error'>;
  ahora?: () => Date;
}

/** CU06 A1, A2 y A4: la solicitud no existe, no es del usuario o ya no está pendiente. No revela cuál de los tres. */
function solicitudNoDisponible() {
  return errores.noEncontrado('SOLICITUD_NO_DISPONIBLE', 'Esta solicitud ya no está disponible.');
}

/**
 * CU06 E1: ya hay un vínculo entre los dos. El mensaje depende de cuál.
 * Con SOLICITUD_RECIBIDA_PENDIENTE el cliente vuelve a pedir el perfil, que trae la solicitud para ofrecer "Aceptar" (CU06 v2).
 */
function vinculoExistente(amistad: Amistad, solicitanteId: string, nombreDelOtro: string): AppError {
  const relacion = amistad.relacionPara(solicitanteId);
  if (relacion === 'amigos') {
    return errores.conflicto('YA_SON_AMIGOS', `Ya sos amigo de ${nombreDelOtro}.`);
  }
  if (relacion === 'solicitudEnviada') {
    return errores.conflicto('SOLICITUD_YA_ENVIADA', `Ya le enviaste una solicitud de amistad a ${nombreDelOtro}.`);
  }
  return errores.conflicto('SOLICITUD_RECIBIDA_PENDIENTE', `${nombreDelOtro} quiere ser tu amigo.`);
}

/** CU06 – Gestionar lista de amigos. */
export class AmigosServicio {
  constructor(private readonly dependencias: DependenciasAmigos) {}

  /** CU06 FP: envía una solicitud de amistad. El aviso al destinatario (paso 5) lo hace un observador. */
  async enviarSolicitud(solicitanteId: string, destinatarioId: string): Promise<SolicitudDto> {
    if (solicitanteId === destinatarioId) {
      throw errores.prohibido('SOLICITUD_PROPIA', 'No podés enviarte una solicitud de amistad a vos mismo.'); // RN1
    }
    const destinatario = await this.dependencias.usuarios.buscarPorId(destinatarioId);
    if (destinatario === null) {
      throw perfilNoDisponible(); // Precondición 2: el destinatario tiene que ser una cuenta activa
    }

    // FP paso 3 y E1: se verifica antes para dar el mensaje justo
    const existente = await this.dependencias.amigos.buscarEntre(solicitanteId, destinatarioId);
    if (existente !== null) {
      throw vinculoExistente(existente, solicitanteId, destinatario.nombre);
    }

    const creada = await this.registrar('cu06_solicitud_no_registrada', { solicitanteId, destinatarioId }, () =>
      this.dependencias.amigos.crearSolicitud(solicitanteId, destinatarioId),
    );
    if (creada === null) {
      // RN2 y RNF-14: el otro envió la suya entre la verificación y el alta; uk_amistad_par frenó la duplicada
      const ganadora = await this.dependencias.amigos.buscarEntre(solicitanteId, destinatarioId);
      throw ganadora ? vinculoExistente(ganadora, solicitanteId, destinatario.nombre) : solicitudNoDisponible();
    }

    const { eventos } = this.dependencias;
    eventos.solicitudEnviada.notificar({ solicitudId: creada.id, solicitanteId, destinatarioId });
    eventos.amistadCambiada.notificar({ autorId: solicitanteId, otroUsuarioId: destinatarioId });

    // FP paso 6: el cliente informa que la solicitud fue enviada
    return {
      id: creada.id,
      usuario: { id: destinatario.id, nombre: destinatario.nombre, fotoUrl: destinatario.fotoUrl },
      fechaSolicitud: creada.fechaSolicitud.toISOString(),
    };
  }

  /** CU06 A1: acepta una solicitud recibida. El aviso a quien la envió (paso 6) lo hace un observador. */
  async aceptarSolicitud(usuarioId: string, solicitudId: string): Promise<AmigoDto> {
    const resultado = await this.registrar('cu06_aceptacion_no_registrada', { usuarioId, solicitudId }, () =>
      this.dependencias.transaccion(async (repositorio) => {
        const solicitud = await repositorio.bloquearPorId(solicitudId);
        if (solicitud === null || !solicitud.esDestinatario(usuarioId)) {
          throw solicitudNoDisponible();
        }
        if (solicitud.sonAmigos()) {
          // Ya la aceptó desde otro dispositivo: se responde igual, sin volver a avisar
          return { amistad: solicitud, recienAceptada: false };
        }
        const aceptada = await repositorio.aceptar(solicitudId, this.ahora()); // Pasos 3 a 5
        return { amistad: aceptada, recienAceptada: true };
      }),
    );
    const { amistad, recienAceptada } = resultado;

    if (recienAceptada) {
      const { eventos } = this.dependencias;
      const evento = { solicitudId, solicitanteId: amistad.solicitanteId, destinatarioId: amistad.destinatarioId };
      eventos.solicitudAceptada.notificar(evento);
      eventos.amistadCambiada.notificar({ autorId: usuarioId, otroUsuarioId: amistad.solicitanteId });
    }
    return this.armarAmigo(amistad.solicitanteId, amistad.fechaRespuesta ?? this.ahora());
  }

  /** CU06 A2: rechaza una solicitud recibida. Nunca se notifica (RN5). */
  async rechazarSolicitud(usuarioId: string, solicitudId: string): Promise<void> {
    const solicitanteId = await this.registrar('cu06_rechazo_no_registrado', { usuarioId, solicitudId }, () =>
      this.dependencias.transaccion(async (repositorio) => {
        const solicitud = await repositorio.bloquearPorId(solicitudId);
        if (solicitud === null || !solicitud.puedeResponder(usuarioId)) {
          throw solicitudNoDisponible();
        }
        await repositorio.eliminar(solicitudId); // Pasos 3 y 4
        return solicitud.solicitanteId;
      }),
    );
    this.dependencias.eventos.amistadCambiada.notificar({ autorId: usuarioId, otroUsuarioId: solicitanteId });
  }

  /** CU06 A4: cancela una solicitud enviada que nadie respondió. */
  async cancelarSolicitud(usuarioId: string, solicitudId: string): Promise<void> {
    const destinatarioId = await this.registrar('cu06_cancelacion_no_registrada', { usuarioId, solicitudId }, () =>
      this.dependencias.transaccion(async (repositorio) => {
        const solicitud = await repositorio.bloquearPorId(solicitudId);
        if (solicitud === null || !solicitud.esSolicitante(usuarioId)) {
          throw solicitudNoDisponible();
        }
        if (solicitud.sonAmigos()) {
          // RNF-14: el destinatario la aceptó justo antes
          throw errores.conflicto('SOLICITUD_YA_ACEPTADA', 'Tu solicitud ya fue aceptada: ahora son amigos.');
        }
        await repositorio.eliminar(solicitudId); // Paso 3
        return solicitud.destinatarioId;
      }),
    );
    // v3: después del commit se retira la notificación que había recibido el destinatario
    this.dependencias.eventos.solicitudCancelada.notificar({ solicitudId, solicitanteId: usuarioId, destinatarioId });
    this.dependencias.eventos.amistadCambiada.notificar({ autorId: usuarioId, otroUsuarioId: destinatarioId });
  }

  /** CU06 A3: elimina a un amigo. La confirmación (pasos 3 y 4) la piden los clientes antes de llamar. */
  async eliminarAmigo(usuarioId: string, amigoId: string): Promise<void> {
    const eliminada = await this.registrar('cu06_eliminacion_no_registrada', { usuarioId, amigoId }, () =>
      this.dependencias.amigos.eliminarAmistad(usuarioId, amigoId),
    );
    if (!eliminada) {
      throw errores.noEncontrado('AMISTAD_NO_DISPONIBLE', 'Ya no son amigos.');
    }
    this.dependencias.eventos.amistadCambiada.notificar({ autorId: usuarioId, otroUsuarioId: amigoId });
  }

  /** CU06 A3 paso 1. */
  async listarAmigos(usuarioId: string, pagina: number): Promise<PaginaDeAmigosDto> {
    const resultado = await this.dependencias.amigos.listarAmigos(usuarioId, pagina, TAMANO_PAGINA_AMIGOS);
    return aPaginaDeAmigosDto(resultado, pagina);
  }

  /** CU06 A1 y A2 paso 1. */
  async listarRecibidas(usuarioId: string, pagina: number): Promise<PaginaDeSolicitudesDto> {
    const resultado = await this.dependencias.amigos.listarRecibidas(usuarioId, pagina, TAMANO_PAGINA_AMIGOS);
    return aPaginaDeSolicitudesDto(resultado, pagina);
  }

  /** CU06 A4 paso 1. */
  async listarEnviadas(usuarioId: string, pagina: number): Promise<PaginaDeSolicitudesDto> {
    const resultado = await this.dependencias.amigos.listarEnviadas(usuarioId, pagina, TAMANO_PAGINA_AMIGOS);
    return aPaginaDeSolicitudesDto(resultado, pagina);
  }

  /** CU39 RN5: cantidad de solicitudes recibidas para el indicador de Amigos. */
  async contarRecibidas(usuarioId: string): Promise<CantidadDeSolicitudesDto> {
    return { cantidad: await this.dependencias.amigos.contarRecibidas(usuarioId) };
  }

  /** A1: el nuevo amigo tal como aparece en la lista. */
  private async armarAmigo(amigoId: string, amigosDesde: Date): Promise<AmigoDto> {
    const amigo = await this.dependencias.usuarios.buscarPorId(amigoId);
    // Si justo cerró su cuenta (CU33), la amistad igual quedó registrada; se responde sin sus datos
    const usuario = amigo
      ? { id: amigo.id, nombre: amigo.nombre, fotoUrl: amigo.fotoUrl }
      : { id: amigoId, nombre: '', fotoUrl: null };
    return { usuario, amigosDesde: amigosDesde.toISOString() };
  }

  /**
   * ER1: si una escritura falla por un error inesperado, se registra qué y con qué IDs, y se relanza para que el manejador
   * responda 500. Lo que había se conserva: la transacción se revierte. Los errores esperados (AppError) pasan sin registrarse.
   */
  private async registrar<T>(evento: string, datos: Record<string, string>, operacion: () => Promise<T>): Promise<T> {
    try {
      return await operacion();
    } catch (error) {
      if (!(error instanceof AppError)) {
        this.dependencias.logger.error({ evento, err: error, ...datos }, 'No se pudo completar la operación sobre la amistad');
      }
      throw error;
    }
  }

  private ahora(): Date {
    return this.dependencias.ahora?.() ?? new Date();
  }
}
