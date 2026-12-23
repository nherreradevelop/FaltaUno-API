import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { MongoClient, type Db } from 'mongodb';
import { MensajeriaRepositorio } from '../src/modulos/mensajeria/mensajeria.repositorio';
import { MensajeriaServicio } from '../src/modulos/mensajeria/mensajeria.servicio';
import { crearRutasMensajeria } from '../src/modulos/mensajeria/mensajeria.rutas';
import { crearManejadorErrores } from '../src/comun/middlewares/manejadorErrores';
import type { Contexto } from '../src/contexto';
import { logger } from '../src/infra/logger';

const integracion = process.env.MONGOD_TEST_BINARY ? describe : describe.skip;
const esperar = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

/** Base y proceso descartables, enlazados a loopback. Nunca conecta a las bases configuradas de la aplicación. */
integracion('CU07 – MongoDB real y rutas HTTP', () => {
  let proceso: ChildProcess, directorio: string, cliente: MongoClient, db: Db, repo: MensajeriaRepositorio;
  let servidor: Server, base: string;
  let servicio: MensajeriaServicio;
  const ana: string = randomUUID(),
    bruno: string = randomUUID(),
    carla: string = randomUUID();
  let activos = new Set([ana, bruno, carla]);
  const eventos = { notificar: jest.fn() };
  const usuarios = {
    buscar: jest.fn(async (ids: string[]) =>
      ids.filter((id) => activos.has(id)).map((id) => ({ id, nombre: id === ana ? 'Ana' : 'Otra persona', fotoUrl: null })),
    ),
  };
  let ahora = new Date('2026-08-31T12:00:00Z');

  beforeAll(async () => {
    const reserva = createServer();
    await new Promise<void>((resolve) => reserva.listen(0, '127.0.0.1', resolve));
    const puerto = (reserva.address() as AddressInfo).port;
    await new Promise<void>((resolve) => reserva.close(() => resolve()));
    directorio = mkdtempSync(path.join(tmpdir(), 'faltauno-cu07-test-'));
    proceso = spawn(
      process.env.MONGOD_TEST_BINARY!,
      [
        '--dbpath',
        directorio,
        '--port',
        String(puerto),
        '--bind_ip',
        '127.0.0.1',
        '--replSet',
        'cu07test',
        '--logpath',
        path.join(directorio, 'mongo.log'),
      ],
      { windowsHide: true, stdio: 'ignore' },
    );
    proceso.on('error', () => undefined);
    cliente = new MongoClient(`mongodb://127.0.0.1:${puerto}/?directConnection=true`, { serverSelectionTimeoutMS: 1500 });
    for (let intento = 0; intento < 20; intento++) {
      try {
        await cliente.connect();
        break;
      } catch (error) {
        if (intento === 19) throw error;
        await esperar(200);
      }
    }
    await cliente
      .db('admin')
      .command({ replSetInitiate: { _id: 'cu07test', members: [{ _id: 0, host: `127.0.0.1:${puerto}` }] } });
    for (let intento = 0; intento < 100; intento++) {
      if ((await cliente.db('admin').command({ hello: 1 })).isWritablePrimary) break;
      await esperar(100);
    }
    db = cliente.db(`cu07_test_${randomUUID().replaceAll('-', '')}`);
    repo = new MensajeriaRepositorio(db);
    await repo.crearIndices();
    servicio = new MensajeriaServicio(repo, usuarios, eventos, 2200, () => ahora);
    const app = express();
    app.use(express.json());
    const contexto = {
      mensajeria: servicio,
      sesiones: { buscarUsuarioId: async (token: string) => (token === 'ana' ? ana : token === 'bruno' ? bruno : null) },
    } as unknown as Contexto;
    app.use('/api/conversaciones', crearRutasMensajeria(contexto));
    app.use(crearManejadorErrores(logger));
    servidor = createServer(app);
    await new Promise<void>((resolve) => servidor.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api/conversaciones`;
  }, 60000);

  beforeEach(async () => {
    ahora = new Date('2026-08-31T12:00:00Z');
    activos = new Set([ana, bruno, carla]);
    await db.collection('mensajes').deleteMany({});
    await db.collection('conversaciones').deleteMany({});
    eventos.notificar.mockClear();
  });

  afterAll(async () => {
    if (servidor) await new Promise<void>((resolve) => servidor.close(() => resolve()));
    if (cliente) {
      await cliente
        .db('admin')
        .command({ shutdown: 1 })
        .catch(() => undefined);
      await cliente.close();
    }
    if (proceso && proceso.exitCode === null) {
      proceso.kill();
      await esperar(500);
    }
    const temporal = path.resolve(tmpdir());
    if (
      directorio &&
      path.resolve(directorio).startsWith(temporal + path.sep) &&
      path.basename(directorio).startsWith('faltauno-cu07-test-')
    ) {
      rmSync(directorio, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }, 15000);

  it('envíos simultáneos crean un solo par, secuencias únicas y ningún duplicado al reintentar', async () => {
    const clave = randomUUID();
    const envios = await Promise.all(Array.from({ length: 5 }, () => servicio.enviar(ana, bruno, 'hola', clave)));
    expect(new Set(envios.map((envio) => envio.mensaje.id)).size).toBe(1);
    expect(await db.collection('conversaciones').countDocuments()).toBe(1);
    expect(await db.collection('mensajes').countDocuments()).toBe(1);
    await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        servicio.enviar(i % 2 ? bruno : ana, i % 2 ? ana : bruno, `mensaje ${i}`, randomUUID()),
      ),
    );
    const documentos = await db.collection('mensajes').find().sort({ secuencia: 1 }).toArray();
    expect(documentos.map((doc) => doc.secuencia)).toEqual([1, 2, 3, 4, 5, 6]);
  }, 15000);

  it('paginación 20 y recuperación de más de una tanda; no marca el mensaje que llega después de mostrar', async () => {
    let id = '';
    for (let i = 0; i < 45; i++) id = (await servicio.enviar(ana, bruno, `mensaje ${i}`, randomUUID())).mensaje.conversacionId;
    const reciente = await servicio.historial(bruno, id);
    expect(reciente.mensajes.map((m) => m.secuencia)).toEqual(Array.from({ length: 20 }, (_, i) => i + 26));
    expect((await servicio.historial(bruno, id, reciente.antesDe!)).mensajes.at(-1)?.secuencia).toBe(25);
    expect((await servicio.historial(bruno, id, undefined, 0)).despuesDe).toBe(20);
    await servicio.leer(bruno, id, 45);
    await servicio.enviar(ana, bruno, 'nuevo mientras leía', randomUUID());
    await servicio.leer(bruno, id, 40);
    expect(await servicio.contarNoLeidas(bruno)).toEqual({ cantidad: 1 });
    expect((await repo.buscar(id, bruno))?.leidoHasta[bruno]).toBe(45);
  }, 20000);

  it('retención por mensaje: excluye vencidos antes del TTL y conserva los recientes', async () => {
    const primero = await servicio.enviar(ana, bruno, 'antiguo', randomUUID());
    ahora = new Date('2027-02-20T12:00:00Z');
    await servicio.enviar(ana, bruno, 'reciente', randomUUID());
    ahora = new Date('2027-02-28T12:00:00Z');
    expect((await servicio.historial(bruno, primero.mensaje.conversacionId)).mensajes.map((m) => m.contenido)).toEqual([
      'reciente',
    ]);
    const lista = await servicio.listar(bruno);
    expect(lista.conversaciones[0].ultimoMensaje?.contenido).toBe('reciente');
    ahora = new Date('2027-08-20T12:00:00Z');
    expect((await servicio.listar(bruno)).conversaciones).toEqual([]);
    expect(await servicio.contarNoLeidas(bruno)).toEqual({ cantidad: 0 });
  });

  it('A1: diez conversaciones por página sin repetir ni omitir cuando comparten fecha', async () => {
    for (let i = 0; i < 12; i++) {
      const otro = randomUUID();
      activos.add(otro);
      await servicio.enviar(ana, otro, `conversación ${i}`, randomUUID());
    }
    const primera = await servicio.listar(ana);
    const segunda = await servicio.listar(ana, primera.cursor!);
    expect(primera.conversaciones).toHaveLength(10);
    expect(segunda.conversaciones).toHaveLength(2);
    expect(new Set([...primera.conversaciones, ...segunda.conversaciones].map((c) => c.id)).size).toBe(12);
    expect(segunda.cursor).toBeNull();
  });

  it('CU33: elimina identificadores, conserva el texto y oculta perfil sin permitir un nuevo envío', async () => {
    const enviado = await servicio.enviar(ana, bruno, 'historial compartido', randomUUID());
    await servicio.anonimizarUsuario(ana);
    activos.delete(ana);
    const guardado = await db.collection('mensajes').findOne({ _id: enviado.mensaje.id } as never);
    expect(guardado?.emisorId).not.toBe(ana);
    expect(guardado?.contenido).toBe('historial compartido');
    const historial = await servicio.historial(bruno, enviado.mensaje.conversacionId);
    expect(historial.conversacion).toMatchObject({ soloLectura: true, interlocutor: { id: null, nombre: 'Usuario eliminado' } });
    expect(await repo.buscar(enviado.mensaje.conversacionId, ana)).toBeNull();
    expect(await db.collection('conversaciones').countDocuments({ par: { $exists: true } })).toBe(0);
    await expect(servicio.enviar(bruno, ana, 'no se puede', randomUUID())).rejects.toMatchObject({ estado: 409 });
  });

  it('HTTP: valida sesión, propiedad, texto, identidad del emisor y reintento idempotente', async () => {
    expect((await fetch(base)).status).toBe(401);
    const cuerpo = { contenido: 'Hola por HTTP', idEnvioCliente: randomUUID(), emisorId: carla };
    const opciones = {
      method: 'POST',
      headers: { Authorization: 'Bearer ana', 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
    };
    const primero = await fetch(`${base}/con-usuario/${bruno}/mensajes`, opciones);
    expect(primero.status).toBe(201);
    const mensaje = (await primero.json()) as { id: string; conversacionId: string };
    const repetido = await fetch(`${base}/con-usuario/${bruno}/mensajes`, opciones);
    expect(repetido.status).toBe(200);
    expect(((await repetido.json()) as { id: string }).id).toBe(mensaje.id);
    expect((await fetch(`${base}/${randomUUID()}/mensajes`, { headers: { Authorization: 'Bearer ana' } })).status).toBe(404);
    expect(
      (await fetch(`${base}/con-usuario/${bruno}/mensajes`, { ...opciones, body: JSON.stringify({ ...cuerpo, contenido: ' ' }) }))
        .status,
    ).toBe(400);
    expect((await db.collection('mensajes').findOne())?.emisorId).toBe(ana);
  });

  it('ER1: una escritura rechazada revierte también la secuencia y el resumen', async () => {
    await servicio.enviar(ana, bruno, 'válido', randomUUID());
    await db.command({ collMod: 'mensajes', validator: { contenido: { $ne: 'rechazado' } }, validationLevel: 'strict' });
    await expect(servicio.enviar(ana, bruno, 'rechazado', randomUUID())).rejects.toThrow();
    expect(await db.collection('mensajes').countDocuments()).toBe(1);
    expect((await db.collection('conversaciones').findOne())?.secuencia).toBe(1);
    await db.command({ collMod: 'mensajes', validator: {} });
  });
});
