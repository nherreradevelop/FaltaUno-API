import { randomUUID } from 'node:crypto';
import type { Collection, Db } from 'mongodb';
import type { NotificacionCreada } from './notificaciones.eventos';

export interface DispositivoPush {
  _id: string;
  usuarioId: string;
  sesionHash: string;
  token: string;
  actualizadoEn: Date;
}

export interface EntregaPush extends NotificacionCreada {
  _id: string;
  instalacionId: string;
  sesionHash: string;
  intentos: number;
  disponibleEn: Date;
  bloqueoHasta: Date;
  reserva: string;
  finalizada: boolean;
  venceEn: Date;
}

/** CU40: registro de instalaciones y cola durable; la asociación a cuenta se reemplaza al iniciar otra sesión. */
export class PushRepositorio {
  private readonly dispositivos: Collection<DispositivoPush>;
  private readonly entregas: Collection<EntregaPush>;

  constructor(db: Db) {
    this.dispositivos = db.collection<DispositivoPush>('dispositivos_push');
    this.entregas = db.collection<EntregaPush>('entregas_push');
  }

  async crearIndices(): Promise<void> {
    await this.dispositivos.createIndexes([
      { key: { usuarioId: 1 }, name: 'ix_push_usuario' },
      { key: { token: 1 }, name: 'uk_push_token', unique: true },
    ]);
    await this.entregas.createIndexes([
      { key: { finalizada: 1, disponibleEn: 1, bloqueoHasta: 1 }, name: 'ix_push_pendiente' },
      { key: { venceEn: 1 }, name: 'ttl_push_entregas', expireAfterSeconds: 0 },
    ]);
  }

  async registrar(dispositivo: DispositivoPush): Promise<void> {
    // Un token de FCM identifica una instalación: no debe quedar vinculado a dos cuentas.
    await this.dispositivos.deleteMany({ token: dispositivo.token, _id: { $ne: dispositivo._id } });
    await this.dispositivos.replaceOne({ _id: dispositivo._id }, dispositivo, { upsert: true });
  }

  async eliminar(instalacionId: string, usuarioId: string, sesionHash: string): Promise<void> {
    await this.dispositivos.deleteOne({ _id: instalacionId, usuarioId, sesionHash });
  }

  dispositivo(instalacionId: string): Promise<DispositivoPush | null> {
    return this.dispositivos.findOne({ _id: instalacionId });
  }

  async retirarToken(instalacionId: string, token: string): Promise<void> {
    await this.dispositivos.deleteOne({ _id: instalacionId, token });
  }

  async encolar(aviso: NotificacionCreada): Promise<void> {
    const dispositivos = await this.dispositivos.find({ usuarioId: aviso.usuarioId }).toArray();
    if (!dispositivos.length) return;
    const ahora = new Date();
    // Conserva la retención de CU40: una notificación vencida no se envía aunque haya una caída prolongada de FCM.
    const venceEn = new Date(new Date(aviso.notificacion.creadaEn).getTime() + 30 * 86400000);
    await this.entregas.bulkWrite(
      dispositivos.map((dispositivo) => ({
        updateOne: {
          filter: { _id: `${aviso.notificacion.id}:${dispositivo._id}:${dispositivo.sesionHash}` },
          update: {
            $setOnInsert: {
              ...aviso,
              instalacionId: dispositivo._id,
              sesionHash: dispositivo.sesionHash,
              intentos: 0,
              disponibleEn: ahora,
              bloqueoHasta: new Date(0),
              reserva: '',
              finalizada: false,
              venceEn,
            },
          },
          upsert: true,
        },
      })),
    );
  }

  reclamar(ahora: Date): Promise<EntregaPush | null> {
    return this.entregas.findOneAndUpdate(
      { finalizada: false, disponibleEn: { $lte: ahora }, bloqueoHasta: { $lte: ahora }, venceEn: { $gt: ahora } },
      { $inc: { intentos: 1 }, $set: { reserva: randomUUID(), bloqueoHasta: new Date(ahora.getTime() + 60000) } },
      { sort: { disponibleEn: 1 }, returnDocument: 'after' },
    );
  }

  async finalizar(entrega: EntregaPush): Promise<void> {
    await this.entregas.updateOne({ _id: entrega._id, reserva: entrega.reserva }, { $set: { finalizada: true } });
  }

  async reintentar(entrega: EntregaPush, ahora: Date): Promise<void> {
    const espera = Math.min(3600000, 1000 * 2 ** Math.min(entrega.intentos, 12));
    await this.entregas.updateOne(
      { _id: entrega._id, reserva: entrega.reserva },
      { $set: { disponibleEn: new Date(ahora.getTime() + espera), bloqueoHasta: new Date(0) } },
    );
  }
}
