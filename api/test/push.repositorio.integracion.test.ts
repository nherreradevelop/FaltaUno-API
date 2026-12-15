import { randomUUID } from 'node:crypto';
import { MongoClient, type Db } from 'mongodb';
import { PushRepositorio } from '../src/modulos/notificaciones/push.repositorio';

const url = process.env.MONGO_URL_TEST;
const integracion = url ? describe : describe.skip;
integracion('CU40 Android – dispositivos y cola Mongo local', () => {
  let cliente: MongoClient;
  let db: Db;
  let repo: PushRepositorio;
  const nombre = `faltauno_test_push_${randomUUID().replaceAll('-', '')}`;
  const dispositivo = { _id: randomUUID(), usuarioId: 'yo', sesionHash: 'hash1', token: 'fcm', actualizadoEn: new Date() };
  const aviso = {
    usuarioId: 'yo',
    notificacion: {
      id: '6740d4f2a1b2c3d4e5f60718',
      tipo: 'gastoRegistrado' as const,
      texto: 'Prueba local',
      destino: null,
      leida: false,
      creadaEn: new Date().toISOString(),
    },
  };
  beforeAll(async () => {
    if (!['localhost', '127.0.0.1'].includes(new URL(url!).hostname)) throw new Error('Las pruebas requieren MongoDB local.');
    cliente = await new MongoClient(url!, { serverSelectionTimeoutMS: 3000 }).connect();
    db = cliente.db(nombre);
    repo = new PushRepositorio(db);
    await repo.crearIndices();
  });
  beforeEach(async () => {
    await db.collection('dispositivos_push').deleteMany({});
    await db.collection('entregas_push').deleteMany({});
  });
  afterAll(async () => {
    if (db) await db.dropDatabase();
    if (cliente) await cliente.close();
  });
  it('una instalación cambia de cuenta; una sesión anterior no puede eliminar el registro nuevo', async () => {
    await repo.registrar(dispositivo);
    await repo.registrar({ ...dispositivo, usuarioId: 'otro', sesionHash: 'hash2' });
    await repo.eliminar(dispositivo._id, 'yo', 'hash1');
    expect((await repo.dispositivo(dispositivo._id))?.usuarioId).toBe('otro');
    await repo.eliminar(dispositivo._id, 'otro', 'hash2');
    expect(await repo.dispositivo(dispositivo._id)).toBeNull();
  });
  it('un token no queda asociado a dos instalaciones y retirar uno antiguo conserva el renovado', async () => {
    await repo.registrar(dispositivo);
    await repo.registrar({ ...dispositivo, _id: 'segunda' });
    expect(await repo.dispositivo(dispositivo._id)).toBeNull();
    await repo.registrar({ ...dispositivo, _id: 'segunda', token: 'renovado' });
    await repo.retirarToken('segunda', 'fcm');
    expect((await repo.dispositivo('segunda'))?.token).toBe('renovado');
  });
  it('deduplica encolados concurrentes y reserva una entrega para un solo trabajador', async () => {
    await repo.registrar(dispositivo);
    await Promise.all(Array.from({ length: 5 }, () => repo.encolar(aviso)));
    expect(await db.collection('entregas_push').countDocuments()).toBe(1);
    const reservas = await Promise.all(Array.from({ length: 5 }, () => repo.reclamar(new Date())));
    expect(reservas.filter(Boolean)).toHaveLength(1);
    await repo.finalizar(reservas.find((r) => r !== null)!);
    await repo.encolar(aviso);
    expect(await repo.reclamar(new Date())).toBeNull();
  });
  it('reintenta después de la espera y una reserva vencida no puede confirmar la nueva', async () => {
    await repo.registrar(dispositivo);
    await repo.encolar(aviso);
    const primera = (await repo.reclamar(new Date()))!;
    await repo.reintentar(primera, new Date());
    expect(await repo.reclamar(new Date())).toBeNull();
    const segunda = (await repo.reclamar(new Date(Date.now() + 5000)))!;
    expect(segunda.intentos).toBe(2);
    await repo.finalizar(primera);
    expect((await db.collection('entregas_push').findOne({}))?.finalizada).toBe(false);
    await repo.finalizar(segunda);
    expect((await db.collection('entregas_push').findOne({}))?.finalizada).toBe(true);
  });
  it('no entrega avisos de otros usuarios ni vencidos por retención de CU40', async () => {
    await repo.registrar(dispositivo);
    await repo.encolar({ ...aviso, usuarioId: 'otro' });
    expect(await db.collection('entregas_push').countDocuments()).toBe(0);
    await repo.encolar({ ...aviso, notificacion: { ...aviso.notificacion, creadaEn: '2020-01-01T00:00:00Z' } });
    expect(await repo.reclamar(new Date())).toBeNull();
  });
});
