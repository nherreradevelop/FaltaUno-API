import { errores } from '../../comun/errores';
import type { Observable } from '../../comun/observable';
import {
  aMensajeDto,
  CONVERSACIONES_POR_PAGINA,
  MAX_CARACTERES_MENSAJE,
  MENSAJES_POR_PAGINA,
  type ConversacionDto,
} from './mensajeria.dto';
import type { EventoMensajeria } from './mensajeria.eventos';
import { aMensaje, type Conversacion, type MensajeriaRepositorio, type ResumenConversacion } from './mensajeria.repositorio';
import type { UsuarioChat, UsuariosChatRepositorio } from './usuarios-chat.repositorio';

type Repositorio = Pick<
  MensajeriaRepositorio,
  | 'buscar'
  | 'buscarPar'
  | 'listar'
  | 'resumen'
  | 'historial'
  | 'guardar'
  | 'envioAnterior'
  | 'contarNoLeidas'
  | 'marcarLeida'
  | 'anonimizar'
>;

/** CU07: reglas compartidas por web y mobile. Pendiente: CU05/CU06, restricción por amistad (aplazada por el equipo). */
export class MensajeriaServicio {
  constructor(
    private readonly repositorio: Repositorio,
    private readonly usuarios: Pick<UsuariosChatRepositorio, 'buscar'>,
    private readonly eventos: Pick<Observable<EventoMensajeria>, 'notificar'>,
    private readonly maxCaracteres = MAX_CARACTERES_MENSAJE,
    private readonly reloj: () => Date = () => new Date(),
  ) {}

  private noEncontrada() {
    return errores.noEncontrado('CONVERSACION_NO_ENCONTRADA', 'La conversación no está disponible.');
  }

  private async propia(id: string, usuarioId: string): Promise<Conversacion> {
    const chat = await this.repositorio.buscar(id, usuarioId);
    if (!chat) throw this.noEncontrada();
    return chat;
  }

  private dto(
    chat: Conversacion,
    usuarioId: string,
    usuarios: UsuarioChat[],
    resumen: ResumenConversacion | null,
  ): ConversacionDto {
    const otroId = chat.participantes.find((id) => id !== usuarioId);
    const otro = usuarios.find((usuario) => usuario.id === otroId);
    return {
      id: chat._id,
      interlocutor: otro ?? { id: null, nombre: 'Usuario eliminado', fotoUrl: null },
      soloLectura: chat.cerrada || !otro,
      sinLeer: Boolean(resumen?.pendientes.length),
      ultimoMensaje: resumen?.ultimo[0] ? aMensajeDto(aMensaje(resumen.ultimo[0]), usuarioId) : null,
      maxCaracteres: this.maxCaracteres,
    };
  }

  /** A1: diez conversaciones por página, orden estable y perfiles recuperados por lote. */
  async listar(usuarioId: string, cursor?: string) {
    const chats = await this.repositorio.listar(usuarioId, this.reloj(), cursor, CONVERSACIONES_POR_PAGINA + 1);
    const pagina = chats.slice(0, CONVERSACIONES_POR_PAGINA);
    const ids = [...new Set(pagina.flatMap((chat) => chat.participantes).filter((id) => id !== usuarioId))];
    const usuarios = await this.usuarios.buscar(ids);
    const ultimo = pagina.at(-1);
    return {
      conversaciones: pagina.map((chat) => this.dto(chat, usuarioId, usuarios, chat)),
      cursor: chats.length > CONVERSACIONES_POR_PAGINA && ultimo ? `${ultimo.ultimoEn.toISOString()}|${ultimo._id}` : null,
    };
  }

  /** FP 1: abrir desde perfil sin persistir conversaciones vacías. */
  async abrir(usuarioId: string, destinatarioId: string): Promise<ConversacionDto> {
    if (usuarioId === destinatarioId) throw errores.validacion({ usuarioId: 'Elegí a otro usuario.' });
    const chat = await this.repositorio.buscarPar(usuarioId, destinatarioId);
    const usuarios = await this.usuarios.buscar([destinatarioId]);
    if (!chat) {
      if (!usuarios[0]) throw this.noEncontrada();
      return {
        id: null,
        interlocutor: usuarios[0],
        soloLectura: false,
        sinLeer: false,
        ultimoMensaje: null,
        maxCaracteres: this.maxCaracteres,
      };
    }
    return this.dto(chat, usuarioId, usuarios, await this.repositorio.resumen(chat._id, usuarioId, this.reloj()));
  }

  /** FP 2, RN1/RN2: historial autorizado, veinte mensajes en orden cronológico. */
  async historial(usuarioId: string, id: string, antesDe?: number, despuesDe?: number) {
    const chat = await this.propia(id, usuarioId);
    const ahora = this.reloj();
    const encontrados = await this.repositorio.historial(id, ahora, antesDe, MENSAJES_POR_PAGINA + 1, despuesDe);
    const pagina = encontrados.slice(0, MENSAJES_POR_PAGINA);
    if (despuesDe === undefined) pagina.reverse();
    const usuarios = await this.usuarios.buscar(chat.participantes.filter((otro) => otro !== usuarioId));
    return {
      conversacion: this.dto(chat, usuarioId, usuarios, await this.repositorio.resumen(id, usuarioId, ahora)),
      mensajes: pagina.map((mensaje) => aMensajeDto(mensaje, usuarioId)),
      antesDe: despuesDe === undefined && encontrados.length > MENSAJES_POR_PAGINA ? (pagina[0]?.secuencia ?? null) : null,
      despuesDe: despuesDe !== undefined && encontrados.length > MENSAJES_POR_PAGINA ? (pagina.at(-1)?.secuencia ?? null) : null,
    };
  }

  /** FP 3–8, E1, ER1/ER2, RNF-10: confirmación durable antes de avisar. */
  async enviar(usuarioId: string, destinatarioId: string, contenido: string, idEnvioCliente: string) {
    if (!contenido.trim() || Array.from(contenido).length > this.maxCaracteres) {
      throw errores.validacion({ contenido: `Escribí un mensaje de hasta ${this.maxCaracteres} caracteres.` });
    }
    if (usuarioId === destinatarioId) throw errores.validacion({ usuarioId: 'Elegí a otro usuario.' });
    const anterior = await this.repositorio.envioAnterior(usuarioId, idEnvioCliente);
    if (anterior) {
      if (anterior.destinatarioId !== destinatarioId || anterior.contenido !== contenido) {
        throw errores.conflicto('ENVIO_REUTILIZADO', 'Ese identificador ya se usó para otro mensaje.');
      }
      if (anterior.venceEn <= this.reloj()) throw errores.conflicto('ENVIO_VENCIDO', 'Ese envío ya venció.');
      return { mensaje: aMensajeDto(anterior, usuarioId), nuevo: false };
    }
    const activos = await this.usuarios.buscar([usuarioId, destinatarioId]);
    if (!activos.some((usuario) => usuario.id === usuarioId)) throw errores.noAutenticado('SESION_INVALIDA', 'Tu sesión venció.');
    if (!activos.some((usuario) => usuario.id === destinatarioId)) {
      throw errores.conflicto('CONVERSACION_CERRADA', 'Esta conversación es de solo lectura porque la cuenta fue cerrada.');
    }
    const resultado = await this.repositorio.guardar({
      emisorId: usuarioId,
      destinatarioId,
      contenido,
      idEnvioCliente,
      ahora: this.reloj(),
    });
    // También valida una colisión concurrente de la clave idempotente.
    const mensaje = resultado.mensaje;
    if (mensaje.destinatarioId !== destinatarioId || mensaje.contenido !== contenido) {
      throw errores.conflicto('ENVIO_REUTILIZADO', 'Ese identificador ya se usó para otro mensaje.');
    }
    if (resultado.nuevo)
      this.eventos.notificar({
        tipo: 'mensajeEnviado',
        conversacionId: mensaje.conversacionId,
        mensajeId: mensaje.id,
        emisorId: usuarioId,
        destinatarioId,
        enviadoEn: mensaje.enviadoEn.toISOString(),
      });
    return { mensaje: aMensajeDto(mensaje, usuarioId), nuevo: resultado.nuevo };
  }

  /** CU39: se cuentan conversaciones pendientes, excluyendo mensajes vencidos incluso antes de que ejecute el TTL. */
  async contarNoLeidas(usuarioId: string) {
    return { cantidad: await this.repositorio.contarNoLeidas(usuarioId, this.reloj()) };
  }

  /** Solo avanza hasta un mensaje que el cliente mostró, sin marcar futuros envíos ni retroceder desde otro dispositivo. */
  async leer(usuarioId: string, id: string, hasta: number) {
    const chat = await this.propia(id, usuarioId);
    if (hasta > chat.secuencia) throw errores.validacion({ hasta: 'Ese mensaje no pertenece al historial mostrado.' });
    if (hasta > (chat.leidoHasta[usuarioId] ?? 0)) {
      await this.repositorio.marcarLeida(id, usuarioId, hasta);
      this.eventos.notificar({ tipo: 'lecturaActualizada', conversacionId: id, usuarioId });
    }
    return this.contarNoLeidas(usuarioId);
  }

  /** Integración CU33: llamar antes del borrado de identidad; nunca se expone como una acción pública del chat. */
  async anonimizarUsuario(usuarioId: string): Promise<void> {
    const afectados = await this.repositorio.anonimizar(usuarioId);
    for (const afectado of afectados) this.eventos.notificar({ tipo: 'conversacionAnonimizada', ...afectado });
  }
}
