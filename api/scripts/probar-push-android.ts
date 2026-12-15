import { MongoClient } from 'mongodb';
import { Observable } from '../src/comun/observable';
import { NotificacionesRepositorio } from '../src/modulos/notificaciones/notificaciones.repositorio';
import { NotificacionesServicio } from '../src/modulos/notificaciones/notificaciones.servicio';
import type { NotificacionCreada } from '../src/modulos/notificaciones/notificaciones.eventos';
import { PushRepositorio } from '../src/modulos/notificaciones/push.repositorio';
import { conectarPushAndroid } from '../src/suscripciones';

/** Prueba manual solo en Mongo local: un aviso explícito de prueba a una única instalación de la cuenta indicada. */
async function probar(): Promise<void> {
  const [usuarioId, instalacionId, estado] = process.argv.slice(2);
  if (!usuarioId || !instalacionId || !['abierta', 'segundo plano', 'cerrada'].includes(estado)) {
    throw new Error('Uso: tsx scripts/probar-push-android.ts <usuarioId> <instalacionId> <abierta|"segundo plano"|cerrada>');
  }
  const url = process.env.MONGO_URL ?? '';
  if (!['localhost', '127.0.0.1', 'mongo'].includes(new URL(url).hostname))
    throw new Error('Esta prueba requiere MongoDB local.');
  const cliente = await new MongoClient(url, { serverSelectionTimeoutMS: 3000 }).connect();
  try {
    const db = cliente.db(process.env.MONGO_DB ?? 'faltauno');
    const registrados = await db
      .collection('dispositivos_push')
      .find({ usuarioId }, { projection: { _id: 1 } })
      .toArray();
    if (registrados.length !== 1 || String(registrados[0]._id) !== instalacionId) {
      throw new Error('La cuenta debe tener únicamente la instalación de prueba indicada. No se enviaron avisos.');
    }
    const push = new PushRepositorio(db);
    let encolada: Promise<void> = Promise.resolve();
    const eventos = new Observable<NotificacionCreada>(() => console.error('Falló el encolado de prueba.'));
    const desconectar = conectarPushAndroid(eventos, {
      encolar: (aviso) => {
        encolada = push.encolar(aviso);
        return encolada;
      },
    });
    const servicio = new NotificacionesServicio(
      new NotificacionesRepositorio(db),
      { emitirAUsuario: () => undefined },
      undefined,
      eventos,
    );
    const notificacion = await servicio.notificar(usuarioId, {
      tipo: 'actividadEditada',
      texto: `Prueba Android: notificación con la app ${estado}.`,
      destino: { tipo: 'actividad', id: '00000000-0000-4000-9110-000000000004' },
    });
    await encolada;
    desconectar();
    for (let intento = 0; intento < 20; intento++) {
      const entrega = await db
        .collection('entregas_push')
        .findOne({ 'notificacion.id': notificacion.id }, { projection: { finalizada: 1, intentos: 1 } });
      if (entrega?.finalizada) {
        console.log(JSON.stringify({ notificacionId: notificacion.id, finalizada: true, intentos: entrega.intentos, estado }));
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error(`La API no confirmó la entrega en diez segundos. Notificación: ${notificacion.id}`);
  } finally {
    await cliente.close();
  }
}
probar().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Falló la prueba Android.');
  process.exitCode = 1;
});
