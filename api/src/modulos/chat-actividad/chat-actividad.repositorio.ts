import { randomUUID } from 'node:crypto';
import type { Collection, Db, ClientSession, Filter } from 'mongodb';

export interface MensajeActividad {
  _id: string;
  actividadId: string;
  emisorId: string;
  contenido: string;
  idEnvioCliente: string;
  secuencia: number;
  enviadoEn: Date;
}
export type EnvioActividad = Omit<MensajeActividad, '_id' | 'secuencia'>;
interface ChatActividad {
  _id: string;
  secuencia: number;
  historialRetirado?: boolean;
  ultimoEn?: Date;
}

/** CU16: colecciones separadas de CU07; retención del historial completo desde el cierre de actividad. */
export class ChatActividadRepositorio {
  private readonly mensajes: Collection<MensajeActividad>;
  private readonly chats: Collection<ChatActividad>;
  private indices?: Promise<void>;
  constructor(private readonly db: Db) {
    this.mensajes = db.collection<MensajeActividad>('mensajes_actividad');
    this.chats = db.collection<ChatActividad>('chats_actividad');
  }
  crearIndices(): Promise<void> {
    this.indices ??= this.mensajes
      .createIndexes([
        { key: { actividadId: 1, secuencia: -1 }, unique: true, name: 'uk_chat_actividad_secuencia' },
        { key: { emisorId: 1, idEnvioCliente: 1 }, unique: true, name: 'uk_chat_actividad_envio' },
      ])
      .then(() => undefined)
      .catch((error: unknown) => {
        this.indices = undefined;
        throw error;
      });
    return this.indices;
  }
  async historial(actividadId: string, antesDe?: number, despuesDe?: number): Promise<MensajeActividad[]> {
    const filtro: Filter<MensajeActividad> = { actividadId };
    if (antesDe !== undefined) filtro.secuencia = { $lt: antesDe };
    if (despuesDe !== undefined) filtro.secuencia = { $gt: despuesDe };
    return this.mensajes
      .find(filtro)
      .sort({ secuencia: despuesDe === undefined ? -1 : 1 })
      .limit(21)
      .toArray();
  }
  async guardar(datos: EnvioActividad): Promise<{ mensaje: MensajeActividad; nuevo: boolean }> {
    await this.crearIndices();
    const session = this.db.client.startSession();
    try {
      return await session.withTransaction(() => this.guardarEnTransaccion(datos, session));
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const anterior = await this.mensajes.findOne({ emisorId: datos.emisorId, idEnvioCliente: datos.idEnvioCliente });
      if (anterior) return { mensaje: anterior, nuevo: false };
      return await session.withTransaction(() => this.guardarEnTransaccion(datos, session));
    } finally {
      await session.endSession();
    }
  }
  async listarParaRetencion(despuesDe?: string): Promise<string[]> {
    const filtro: Filter<ChatActividad> = { historialRetirado: { $ne: true } };
    if (despuesDe) filtro._id = { $gt: despuesDe };
    return (await this.chats.find(filtro).sort({ _id: 1 }).limit(100).toArray()).map((chat) => chat._id);
  }
  async retirarHistorial(actividadId: string): Promise<void> {
    await this.mensajes.deleteMany({ actividadId });
    // Solo se marca después de borrar. Un fallo intermedio deja el trabajo disponible para reintento.
    await this.chats.updateOne({ _id: actividadId }, { $set: { historialRetirado: true } });
  }
  private async guardarEnTransaccion(datos: EnvioActividad, session: ClientSession) {
    const anterior = await this.mensajes.findOne({ emisorId: datos.emisorId, idEnvioCliente: datos.idEnvioCliente }, { session });
    if (anterior) return { mensaje: anterior, nuevo: false };
    const chat = await this.chats.findOneAndUpdate(
      { _id: datos.actividadId },
      { $inc: { secuencia: 1 }, $max: { ultimoEn: datos.enviadoEn } },
      { upsert: true, returnDocument: 'after', session },
    );
    if (!chat) throw new Error('No se pudo abrir el chat de actividad.');
    const mensaje: MensajeActividad = {
      ...datos,
      _id: randomUUID(),
      secuencia: chat.secuencia,
      // La fecha no retrocede si un envío concurrente fue reintentado después de otro.
      enviadoEn: chat.ultimoEn ?? datos.enviadoEn,
    };
    await this.mensajes.insertOne(mensaje, { session });
    return { mensaje, nuevo: true };
  }
}
