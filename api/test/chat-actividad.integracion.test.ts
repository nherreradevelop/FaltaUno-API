import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { MongoClient, type Db } from 'mongodb';
import type { Contexto } from '../src/contexto';
import { logger } from '../src/infra/logger';
import { errores } from '../src/comun/errores';
import { crearManejadorErrores } from '../src/comun/middlewares/manejadorErrores';
import { ChatActividadRepositorio } from '../src/modulos/chat-actividad/chat-actividad.repositorio';
import { ChatActividadServicio } from '../src/modulos/chat-actividad/chat-actividad.servicio';
import { crearRutasChatActividad } from '../src/modulos/chat-actividad/chat-actividad.rutas';
import type { AccesoChat } from '../src/modulos/chat-actividad/acceso-chat.repositorio';
import type { Pool } from 'pg';
import { RetencionChatActividad } from '../src/modulos/chat-actividad/chat-actividad.retencion';

const integracion = process.env.MONGOD_TEST_BINARY ? describe : describe.skip;
const esperar = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Mongo real descartable. Autorización PostgreSQL se sustituye por membresía mutable; HTTP usa sesiones de prueba. */
integracion('CU16: MongoDB real y HTTP', () => {
  let proceso: ChildProcess, directorio: string, cliente: MongoClient, db: Db, servidor: Server, base: string;
  let repo: ChatActividadRepositorio, servicio: ChatActividadServicio;
  const ana: string = randomUUID(),
    bruno: string = randomUUID(),
    actividadId: string = randomUUID();
  const miembros = new Set([ana, bruno]);
  let estado = 'programada';
  let ahora = new Date('2027-02-28T12:00:00Z');
  let fechaCierre: Date | null = null;
  const eventos = { notificar: jest.fn() };
  const acceso = {
    async autorizar<T>(id: string, usuarioId: string, operacion: (a: AccesoChat) => Promise<T>) {
      if (id !== actividadId) throw errores.noEncontrado('ACTIVIDAD_NO_ENCONTRADA', 'No existe');
      if (!miembros.has(usuarioId)) throw errores.prohibido('SIN_ACCESO_CHAT', 'Sin acceso');
      return operacion({ nombre: 'Actividad', estado, fechaArchivado: fechaCierre, fechaCancelacion: fechaCierre });
    },
    async destinatarios() {
      return [...miembros];
    },
  };
  beforeAll(async () => {
    const reserva = createServer();
    await new Promise<void>((resolve) => reserva.listen(0, '127.0.0.1', resolve));
    const puerto = (reserva.address() as AddressInfo).port;
    await new Promise<void>((resolve) => reserva.close(() => resolve()));
    directorio = mkdtempSync(path.join(tmpdir(), 'faltauno-cu16-test-'));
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
        'cu16test',
        '--logpath',
        path.join(directorio, 'mongo.log'),
      ],
      { windowsHide: true, stdio: 'ignore' },
    );
    proceso.on('error', () => undefined);
    cliente = new MongoClient(`mongodb://127.0.0.1:${puerto}/?directConnection=true`, { serverSelectionTimeoutMS: 1500 });
    for (let i = 0; i < 20; i++) {
      try {
        await cliente.connect();
        break;
      } catch (error) {
        if (i === 19) throw error;
        await esperar(200);
      }
    }
    await cliente
      .db('admin')
      .command({ replSetInitiate: { _id: 'cu16test', members: [{ _id: 0, host: `127.0.0.1:${puerto}` }] } });
    for (let i = 0; i < 100; i++) {
      if ((await cliente.db('admin').command({ hello: 1 })).isWritablePrimary) break;
      await esperar(100);
    }
    db = cliente.db(`cu16_test_${randomUUID().replaceAll('-', '')}`);
    repo = new ChatActividadRepositorio(db);
    await repo.crearIndices();
    servicio = new ChatActividadServicio(
      acceso,
      repo,
      { buscar: async (ids) => ids.map((id) => ({ id, nombre: 'Persona', fotoUrl: null })) },
      eventos,
      2200,
      6,
      () => ahora,
    );
    const contexto = {
      chatActividad: servicio,
      logger,
      sesiones: { buscarUsuarioId: async (token: string) => (token === 'ana' ? ana : token === 'bruno' ? bruno : null) },
    } as unknown as Contexto;
    const app = express();
    app.use(express.json());
    app.use('/api/actividades/:actividadId/chat', crearRutasChatActividad(contexto));
    app.use(crearManejadorErrores(logger));
    servidor = createServer(app);
    await new Promise<void>((resolve) => servidor.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api/actividades/${actividadId}/chat`;
  }, 60000);
  beforeEach(async () => {
    estado = 'programada';
    ahora = new Date('2027-02-28T12:00:00Z');
    fechaCierre = null;
    miembros.add(ana);
    miembros.add(bruno);
    eventos.notificar.mockClear();
    await db.collection('mensajes_actividad').deleteMany({});
    await db.collection('chats_actividad').deleteMany({});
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
    if (
      directorio &&
      path.resolve(directorio).startsWith(path.resolve(tmpdir()) + path.sep) &&
      path.basename(directorio).startsWith('faltauno-cu16-test-')
    ) {
      rmSync(directorio, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }, 15000);
  const post = (contenido: string, clave = randomUUID()) => ({
    method: 'POST',
    headers: { Authorization: 'Bearer ana', 'Content-Type': 'application/json' },
    body: JSON.stringify({ contenido, idEnvioCliente: clave, emisorId: bruno }),
  });
  it('HTTP autentica, valida identidad/cuerpo, rechaza cursores incompatibles y reintenta sin duplicar', async () => {
    expect((await fetch(base)).status).toBe(401);
    const opciones = post('Mensaje HTTP');
    const enviado = await fetch(`${base}/mensajes`, opciones);
    expect(enviado.status).toBe(201);
    const mensaje = (await enviado.json()) as { id: string; emisorId: string };
    expect(mensaje.emisorId).toBe(ana);
    const repetido = await fetch(`${base}/mensajes`, opciones);
    expect(repetido.status).toBe(200);
    expect(((await repetido.json()) as { id: string }).id).toBe(mensaje.id);
    expect((await fetch(`${base}/mensajes`, post(' '))).status).toBe(400);
    expect((await fetch(`${base}/mensajes`, post('x'.repeat(2201)))).status).toBe(400);
    expect((await fetch(`${base}?antesDe=1&despuesDe=0`, { headers: { Authorization: 'Bearer ana' } })).status).toBe(400);
    expect(await db.collection('mensajes_actividad').countDocuments()).toBe(1);
    expect(eventos.notificar).toHaveBeenCalledTimes(1);
  });
  it('concurrencia: una sola secuencia por actividad y un mensaje por clave idempotente', async () => {
    const clave = randomUUID();
    const resultados = await Promise.all(Array.from({ length: 8 }, () => servicio.enviar(ana, actividadId, 'Mismo', clave)));
    expect(new Set(resultados.map((r) => r.mensaje.id)).size).toBe(1);
    expect(resultados.filter((r) => r.nuevo)).toHaveLength(1);
    await Promise.all(
      Array.from({ length: 8 }, (_, i) => servicio.enviar(i % 2 ? ana : bruno, actividadId, String(i), randomUUID())),
    );
    const mensajes = await db.collection('mensajes_actividad').find().sort({ secuencia: 1 }).toArray();
    expect(mensajes.map((m) => m.secuencia)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(await db.collection('chats_actividad').countDocuments()).toBe(1);
    expect(await db.collection('mensajes').countDocuments()).toBe(0);
  }, 15000);
  it('paginación sin pérdida y sin mezclar actividades, incluyendo recuperación hacia adelante', async () => {
    for (let i = 0; i < 45; i++) await servicio.enviar(ana, actividadId, String(i), randomUUID());
    await repo.guardar({
      actividadId: randomUUID(),
      emisorId: ana,
      contenido: 'Ajeno',
      idEnvioCliente: randomUUID(),
      enviadoEn: new Date(),
    });
    const primera = await servicio.historial(bruno, actividadId);
    const segunda = await servicio.historial(bruno, actividadId, primera.antesDe!);
    const tercera = await servicio.historial(bruno, actividadId, segunda.antesDe!);
    expect([...tercera.mensajes, ...segunda.mensajes, ...primera.mensajes].map((m) => m.secuencia)).toEqual(
      Array.from({ length: 45 }, (_, i) => i + 1),
    );
    expect(tercera.antesDe).toBeNull();
    expect((await servicio.historial(bruno, actividadId, undefined, 20)).mensajes.map((m) => m.secuencia)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 21),
    );
  });
  it('E2/E3 HTTP: revoca lectura/envío y conserva historial al cancelar', async () => {
    await servicio.enviar(ana, actividadId, 'Histórico', randomUUID());
    miembros.delete(ana);
    const headers = { Authorization: 'Bearer ana' };
    expect((await fetch(base, { headers })).status).toBe(403);
    expect((await fetch(`${base}/mensajes`, post('Ya no'))).status).toBe(403);
    miembros.add(ana);
    estado = 'cancelada';
    expect((await fetch(`${base}/mensajes`, post('Cancelada'))).status).toBe(409);
    expect(await (await fetch(base, { headers })).json()).toMatchObject({
      soloLectura: true,
      mensajes: [expect.objectContaining({ contenido: 'Histórico' })],
    });
    expect((await fetch(base.replace(actividadId, randomUUID()), { headers })).status).toBe(404);
  });
  it('ER1: rollback Mongo revierte mensaje y secuencia, y HTTP devuelve error sin filtrar texto', async () => {
    await servicio.enviar(ana, actividadId, 'Válido', randomUUID());
    await db.command({
      collMod: 'mensajes_actividad',
      validator: { contenido: { $ne: 'secreto_rechazado' } },
      validationLevel: 'strict',
    });
    try {
      const rechazo = await fetch(`${base}/mensajes`, post('secreto_rechazado'));
      expect(rechazo.status).toBe(503);
      expect(await rechazo.text()).not.toContain('secreto_rechazado');
      expect(await db.collection('mensajes_actividad').countDocuments()).toBe(1);
      expect((await db.collection('chats_actividad').findOne())?.secuencia).toBe(1);
      expect(eventos.notificar).toHaveBeenCalledTimes(1);
    } finally {
      await db.command({ collMod: 'mensajes_actividad', validator: {} });
    }
  });
  it.each(['archivada', 'cancelada'])(
    'RN5/RNF-16: retira físicamente el historial de %s al vencer, sin tocar actividades activas',
    async (estadoCerrado) => {
      ahora = new Date('2020-01-01T12:00:00Z');
      await servicio.enviar(ana, actividadId, 'Mensaje antiguo conservado hasta el cierre', randomUUID());
      const otraActividad = randomUUID();
      await repo.guardar({
        actividadId: otraActividad,
        emisorId: ana,
        contenido: 'Actividad activa',
        idEnvioCliente: randomUUID(),
        enviadoEn: ahora,
      });
      estado = estadoCerrado;
      fechaCierre = new Date('2026-08-31T12:00:00Z');
      ahora = new Date('2027-02-28T11:59:59.999Z');
      const consulta = {
        query: jest.fn(async (sql: string) => ({
          rows: sql.startsWith('SELECT')
            ? [
                { id: actividadId, estado, fechaArchivado: fechaCierre, fechaCancelacion: fechaCierre },
                { id: otraActividad, estado: 'iniciada', fechaArchivado: null, fechaCancelacion: null },
              ]
            : [],
        })),
        release: jest.fn(),
      };
      const pool = { connect: async () => consulta } as unknown as Pick<Pool, 'connect'>;
      const tarea = new RetencionChatActividad(pool, repo, 6, logger, () => ahora);
      await tarea.ejecutar();
      expect((await servicio.historial(bruno, actividadId)).mensajes).toHaveLength(1);
      expect(await db.collection('mensajes_actividad').countDocuments({ actividadId })).toBe(1);
      ahora = new Date('2027-02-28T12:00:00Z');
      // Expira al consultar incluso antes de que el trabajo físico corra.
      expect(await servicio.historial(bruno, actividadId)).toMatchObject({ historialVencido: true, mensajes: [] });
      expect(await db.collection('mensajes_actividad').countDocuments({ actividadId })).toBe(1);
      await tarea.ejecutar();
      expect(await db.collection('mensajes_actividad').countDocuments({ actividadId })).toBe(0);
      expect(await repo.listarParaRetencion()).toEqual([otraActividad]);
      expect((await repo.historial(otraActividad))[0].contenido).toBe('Actividad activa');
    },
  );
  it('RN3: mantiene fechas cronológicas aun si un envío concurrente llega con una hora anterior', async () => {
    const enviar = (fecha: string) =>
      repo.guardar({ actividadId, emisorId: ana, contenido: 'Orden', idEnvioCliente: randomUUID(), enviadoEn: new Date(fecha) });
    await enviar('2026-08-31T12:00:02Z');
    await enviar('2026-08-31T12:00:01Z');
    const mensajes = await repo.historial(actividadId, undefined, 0);
    expect(mensajes.map((m) => m.secuencia)).toEqual([1, 2]);
    expect(mensajes[0].enviadoEn.getTime()).toBeLessThanOrEqual(mensajes[1].enviadoEn.getTime());
  });
});
