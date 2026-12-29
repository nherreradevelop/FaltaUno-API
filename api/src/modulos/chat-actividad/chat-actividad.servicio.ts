import { errores } from '../../comun/errores';
import type { Observable } from '../../comun/observable';
import type { AccesoChatRepositorio } from './acceso-chat.repositorio';
import type { ChatActividadRepositorio, MensajeActividad } from './chat-actividad.repositorio';
import type { UsuariosChatRepositorio } from '../mensajeria/usuarios-chat.repositorio';
import { admiteMensajes, vencimientoHistorial } from './chat-actividad.politica';

export interface EventoChatActividad {
  actividadId: string;
  mensajeId: string;
  emisorId: string;
  enviadoEn: string;
}
const aDto = (mensaje: MensajeActividad, usuarioId: string) => ({
  id: mensaje._id,
  actividadId: mensaje.actividadId,
  emisorId: mensaje.emisorId,
  esPropio: mensaje.emisorId === usuarioId,
  contenido: mensaje.contenido,
  secuencia: mensaje.secuencia,
  enviadoEn: mensaje.enviadoEn.toISOString(),
});

export class ChatActividadServicio {
  constructor(
    private readonly acceso: AccesoChatRepositorio,
    private readonly mensajes: Pick<ChatActividadRepositorio, 'historial' | 'guardar'>,
    private readonly usuarios: Pick<UsuariosChatRepositorio, 'buscar'>,
    private readonly eventos: Pick<Observable<EventoChatActividad>, 'notificar'>,
    private readonly maxCaracteres = 2200,
    private readonly retencionMeses = 6,
    private readonly reloj: () => Date = () => new Date(),
  ) {}
  async historial(usuarioId: string, actividadId: string, antesDe?: number, despuesDe?: number) {
    return this.acceso.autorizar(actividadId, usuarioId, async (actividad) => {
      const venceEn = vencimientoHistorial(actividad, this.retencionMeses);
      const historialVencido = venceEn !== null && venceEn <= this.reloj();
      // La política se aplica al consultar, aunque la limpieza física esté pendiente o haya fallado.
      const encontrados = historialVencido ? [] : await this.mensajes.historial(actividadId, antesDe, despuesDe);
      const pagina = encontrados.slice(0, 20);
      if (despuesDe === undefined) pagina.reverse();
      const autores = await this.usuarios.buscar([...new Set(pagina.map((mensaje) => mensaje.emisorId))]);
      return {
        actividadId,
        nombre: actividad.nombre,
        soloLectura: !admiteMensajes(actividad.estado),
        historialVenceEn: venceEn?.toISOString() ?? null,
        historialVencido,
        retencionMeses: this.retencionMeses,
        maxCaracteres: this.maxCaracteres,
        mensajes: pagina.map((mensaje) => {
          const autor = autores.find((usuario) => usuario.id === mensaje.emisorId);
          return {
            ...aDto(mensaje, usuarioId),
            emisorId: autor?.id ?? null,
            emisor: autor ?? { id: null, nombre: 'Usuario eliminado', fotoUrl: null },
          };
        }),
        antesDe: despuesDe === undefined && encontrados.length > 20 ? pagina[0].secuencia : null,
        despuesDe: despuesDe !== undefined && encontrados.length > 20 ? pagina.at(-1)!.secuencia : null,
      };
    });
  }
  async enviar(usuarioId: string, actividadId: string, contenido: string, idEnvioCliente: string) {
    const resultado = await this.acceso.autorizar(actividadId, usuarioId, async (actividad) => {
      if (!admiteMensajes(actividad.estado)) {
        throw errores.conflicto('CHAT_SOLO_LECTURA', 'El chat de la actividad está en modo solo lectura.');
      }
      if (!contenido.trim() || Array.from(contenido).length > this.maxCaracteres) {
        throw errores.validacion({ contenido: `Escribí un mensaje de hasta ${this.maxCaracteres} caracteres.` });
      }
      const guardado = await this.mensajes.guardar({
        actividadId,
        emisorId: usuarioId,
        contenido,
        idEnvioCliente,
        enviadoEn: this.reloj(),
      });
      if (guardado.mensaje.actividadId !== actividadId || guardado.mensaje.contenido !== contenido) {
        throw errores.conflicto('ENVIO_REUTILIZADO', 'Ese identificador ya se usó para otro mensaje.');
      }
      return guardado;
    });
    if (resultado.nuevo)
      this.eventos.notificar({
        actividadId,
        emisorId: usuarioId,
        mensajeId: resultado.mensaje._id,
        enviadoEn: resultado.mensaje.enviadoEn.toISOString(),
      });
    return { mensaje: aDto(resultado.mensaje, usuarioId), nuevo: resultado.nuevo };
  }
}
