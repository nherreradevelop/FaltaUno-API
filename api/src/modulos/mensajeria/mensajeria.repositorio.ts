import { randomUUID } from 'node:crypto';
import { type Collection, type Db, type ClientSession, type Filter } from 'mongodb';
import { errores } from '../../comun/errores';
import { Mensaje, vencimientoMensaje } from './mensaje.entidad';

export interface Conversacion {
  _id: string;
  participantes: string[];
  leidoHasta: Record<string, number>;
  secuencia: number;
  ultimoEn: Date;
  cerrada: boolean;
}
interface DocumentoMensaje {
  _id: string;
  conversacionId: string;
  emisorId: string;
  destinatarioId: string;
  contenido: string;
  secuencia: number;
  enviadoEn: Date;
  venceEn: Date;
  idEnvioCliente: string;
}
export interface ResumenConversacion extends Conversacion {
  ultimo: DocumentoMensaje[];
  pendientes: DocumentoMensaje[];
}
export interface DatosEnvio {
  emisorId: string;
  destinatarioId: string;
  contenido: string;
  idEnvioCliente: string;
  ahora: Date;
}

export function aMensaje(doc: DocumentoMensaje): Mensaje {
  return new Mensaje(
    doc._id,
    doc.conversacionId,
    doc.emisorId,
    doc.destinatarioId,
    doc.contenido,
    doc.secuencia,
    doc.enviadoEn,
    doc.venceEn,
    doc.idEnvioCliente,
  );
}

/** CU07: persistencia MongoDB. El mensaje y el resumen se confirman juntos; el contenido solo vive en mensajes. */
export class MensajeriaRepositorio {
  private readonly conversaciones: Collection<Conversacion>;
  private readonly mensajes: Collection<DocumentoMensaje>;
  private indices?: Promise<void>;

  constructor(private readonly db: Db) {
    this.conversaciones = db.collection<Conversacion>('conversaciones');
    this.mensajes = db.collection<DocumentoMensaje>('mensajes');
  }

  crearIndices(): Promise<void> {
    this.indices ??= (async () => {
      await this.conversaciones.createIndexes([
        { key: { participantes: 1, ultimoEn: -1, _id: -1 }, name: 'ix_chat_usuario_ultimo' },
        { key: { par: 1 }, unique: true, name: 'uk_chat_par', sparse: true },
      ]);
      await this.mensajes.createIndexes([
        { key: { conversacionId: 1, secuencia: -1 }, unique: true, name: 'uk_chat_secuencia' },
        { key: { emisorId: 1, idEnvioCliente: 1 }, unique: true, name: 'uk_chat_envio' },
        { key: { conversacionId: 1, destinatarioId: 1, secuencia: -1 }, name: 'ix_chat_pendientes' },
        { key: { venceEn: 1 }, expireAfterSeconds: 0, name: 'ttl_chat_seis_meses' },
      ]);
    })().catch((error: unknown) => {
      this.indices = undefined;
      throw error;
    });
    return this.indices;
  }

  buscar(id: string, usuarioId: string): Promise<Conversacion | null> {
    return this.conversaciones.findOne({ _id: id, participantes: usuarioId });
  }

  buscarPar(uno: string, otro: string): Promise<Conversacion | null> {
    return this.conversaciones.findOne({ par: [uno, otro].sort().join(':') } as Filter<Conversacion>);
  }

  private resumenes(usuarioId: string, ahora: Date) {
    return [
      { $match: { participantes: usuarioId } },
      {
        $lookup: {
          from: 'mensajes',
          let: { chat: '$_id' },
          pipeline: [
            { $match: { venceEn: { $gt: ahora }, $expr: { $eq: ['$conversacionId', '$$chat'] } } },
            { $sort: { secuencia: -1 } },
            { $limit: 1 },
          ],
          as: 'ultimo',
        },
      },
      { $match: { 'ultimo.0': { $exists: true } } },
      {
        $lookup: {
          from: 'mensajes',
          let: { chat: '$_id', leido: { $ifNull: [`$leidoHasta.${usuarioId}`, 0] } },
          pipeline: [
            {
              $match: {
                destinatarioId: usuarioId,
                venceEn: { $gt: ahora },
                $expr: { $and: [{ $eq: ['$conversacionId', '$$chat'] }, { $gt: ['$secuencia', '$$leido'] }] },
              },
            },
            { $limit: 1 },
            { $project: { _id: 1 } },
          ],
          as: 'pendientes',
        },
      },
    ];
  }

  async listar(usuarioId: string, ahora: Date, cursor: string | undefined, cantidad: number): Promise<ResumenConversacion[]> {
    const filtro: Filter<Conversacion> = { participantes: usuarioId };
    if (cursor) {
      const [fecha, id] = cursor.split('|');
      const hasta = new Date(fecha);
      if (Number.isNaN(hasta.getTime())) throw errores.validacion({ cursor: 'La página solicitada no es válida.' });
      filtro.$or = [{ ultimoEn: { $lt: hasta } }, { ultimoEn: hasta, _id: { $lt: id } }];
    }
    return this.conversaciones
      .aggregate<ResumenConversacion>([
        { $match: filtro },
        { $sort: { ultimoEn: -1, _id: -1 } },
        ...this.resumenes(usuarioId, ahora),
        { $limit: cantidad },
      ])
      .toArray();
  }

  async resumen(id: string, usuarioId: string, ahora: Date): Promise<ResumenConversacion | null> {
    const lista = await this.conversaciones
      .aggregate<ResumenConversacion>([{ $match: { _id: id } }, ...this.resumenes(usuarioId, ahora)])
      .toArray();
    return lista[0] ?? null;
  }

  async contarNoLeidas(usuarioId: string, ahora: Date): Promise<number> {
    const lista = await this.conversaciones
      .aggregate<{ cantidad: number }>([
        ...this.resumenes(usuarioId, ahora),
        { $match: { 'pendientes.0': { $exists: true } } },
        { $count: 'cantidad' },
      ])
      .toArray();
    return lista[0]?.cantidad ?? 0;
  }

  async historial(
    id: string,
    ahora: Date,
    antesDe: number | undefined,
    cantidad: number,
    despuesDe?: number,
  ): Promise<Mensaje[]> {
    const filtro: Filter<DocumentoMensaje> = { conversacionId: id, venceEn: { $gt: ahora } };
    if (antesDe) filtro.secuencia = { $lt: antesDe };
    if (despuesDe !== undefined) filtro.secuencia = { $gt: despuesDe };
    return (
      await this.mensajes
        .find(filtro)
        .sort({ secuencia: despuesDe === undefined ? -1 : 1 })
        .limit(cantidad)
        .toArray()
    ).map(aMensaje);
  }

  async envioAnterior(emisorId: string, idEnvioCliente: string): Promise<Mensaje | null> {
    const doc = await this.mensajes.findOne({ emisorId, idEnvioCliente });
    return doc ? aMensaje(doc) : null;
  }

  async guardar(datos: DatosEnvio): Promise<{ mensaje: Mensaje; nuevo: boolean }> {
    await this.crearIndices();
    const session = this.db.client.startSession();
    try {
      return await session.withTransaction(async () => this.guardarEnTransaccion(datos, session));
    } catch (error) {
      // Dos primeros envíos pueden competir por el mismo par o por la misma clave idempotente.
      if ((error as { code?: number }).code !== 11000) throw error;
      const anterior = await this.envioAnterior(datos.emisorId, datos.idEnvioCliente);
      if (anterior) return { mensaje: anterior, nuevo: false };
      return await session.withTransaction(async () => this.guardarEnTransaccion(datos, session));
    } finally {
      await session.endSession();
    }
  }

  private async guardarEnTransaccion(datos: DatosEnvio, session: ClientSession) {
    const { emisorId, destinatarioId, contenido, idEnvioCliente, ahora } = datos;
    const anterior = await this.mensajes.findOne({ emisorId, idEnvioCliente }, { session });
    if (anterior) return { mensaje: aMensaje(anterior), nuevo: false };
    const par = [emisorId, destinatarioId].sort().join(':');
    const chat = await this.conversaciones.findOneAndUpdate(
      { par, cerrada: false } as Filter<Conversacion>,
      {
        $setOnInsert: { _id: randomUUID(), participantes: [emisorId, destinatarioId].sort(), leidoHasta: {}, cerrada: false },
        $inc: { secuencia: 1 },
        $max: { ultimoEn: ahora },
      },
      { upsert: true, returnDocument: 'after', session },
    );
    if (!chat) throw new Error('No se pudo crear la conversación.');
    const mensaje: DocumentoMensaje = {
      _id: randomUUID(),
      conversacionId: chat._id,
      emisorId,
      destinatarioId,
      contenido,
      idEnvioCliente,
      secuencia: chat.secuencia,
      enviadoEn: ahora,
      venceEn: vencimientoMensaje(ahora),
    };
    await this.mensajes.insertOne(mensaje, { session });
    return { mensaje: aMensaje(mensaje), nuevo: true };
  }

  async marcarLeida(id: string, usuarioId: string, hasta: number): Promise<void> {
    await this.conversaciones.updateOne({ _id: id, participantes: usuarioId }, { $max: { [`leidoHasta.${usuarioId}`]: hasta } });
  }

  /** CU33: invocar antes de eliminar la cuenta. Sustituye los IDs por un alias irreconocible y cierra los chats. */
  async anonimizar(usuarioId: string): Promise<{ conversacionId: string; usuarioId: string }[]> {
    const session = this.db.client.startSession();
    try {
      return await session.withTransaction(async () => {
        const chats = await this.conversaciones.find({ participantes: usuarioId }, { session }).toArray();
        const alias = `eliminado:${randomUUID()}`;
        if (chats.length)
          await this.conversaciones.bulkWrite(
            chats.map((chat) => ({
              updateOne: {
                filter: { _id: chat._id },
                update: {
                  $set: { participantes: chat.participantes.map((id) => (id === usuarioId ? alias : id)), cerrada: true },
                  $unset: { par: '', [`leidoHasta.${usuarioId}`]: '' },
                },
              },
            })),
            { session },
          );
        await this.mensajes.updateMany({ emisorId: usuarioId }, { $set: { emisorId: alias } }, { session });
        await this.mensajes.updateMany({ destinatarioId: usuarioId }, { $set: { destinatarioId: alias } }, { session });
        return chats.flatMap((chat) =>
          chat.participantes.filter((id) => id !== usuarioId).map((id) => ({ conversacionId: chat._id, usuarioId: id })),
        );
      });
    } finally {
      await session.endSession();
    }
  }
}
