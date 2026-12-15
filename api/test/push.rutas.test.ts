import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Contexto } from '../src/contexto';
import { logger } from '../src/infra/logger';
import { crearManejadorErrores } from '../src/comun/middlewares/manejadorErrores';
import { crearRutasNotificaciones } from '../src/modulos/notificaciones/notificaciones.rutas';
import { Observable } from '../src/comun/observable';
import { conectarPushAndroid } from '../src/suscripciones';
import type { NotificacionCreada } from '../src/modulos/notificaciones/notificaciones.eventos';

describe('CU40 Android – registro HTTP y Observer', () => {
  const id = '00000000-0000-4000-9110-000000000001';
  const registrar = jest.fn().mockResolvedValue(undefined);
  const eliminar = jest.fn().mockResolvedValue(undefined);
  let servidor: Server;
  let base: string;
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    const contexto = {
      sesiones: { buscarUsuarioId: async (token: string) => (token === 'valida' ? 'yo' : null) },
      pushAndroid: { registrar, eliminar },
      notificaciones: {},
    } as unknown as Contexto;
    app.use('/api/notificaciones', crearRutasNotificaciones(contexto));
    app.use(crearManejadorErrores(logger));
    servidor = createServer(app);
    await new Promise<void>((resolve) => servidor.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api/notificaciones/dispositivos`;
  });
  beforeEach(() => jest.clearAllMocks());
  afterAll(async () => {
    await new Promise<void>((resolve, reject) => servidor.close((error) => (error ? reject(error) : resolve())));
  });
  const opciones = (body: unknown, token = 'valida') => ({
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  it('exige sesión y nunca invoca el registro con una sesión inválida', async () => {
    const respuesta = await fetch(`${base}/${id}`, opciones({ token: 'fcm', plataforma: 'android' }, 'vencida'));
    expect(respuesta.status).toBe(401);
    expect(registrar).not.toHaveBeenCalled();
  });
  it('toma la cuenta de la sesión, ignora usuarioId del cuerpo y devuelve 204', async () => {
    const respuesta = await fetch(`${base}/${id}`, opciones({ token: 'fcm', plataforma: 'android', usuarioId: 'otro' }));
    expect(respuesta.status).toBe(204);
    expect(registrar).toHaveBeenCalledWith('yo', 'valida', id, 'fcm');
  });
  it.each([
    { token: '', plataforma: 'android' },
    { token: 'fcm', plataforma: 'ios' },
    { token: 'x'.repeat(4097), plataforma: 'android' },
  ])('rechaza entradas inválidas sin persistir (%p)', async (body) => {
    expect((await fetch(`${base}/${id}`, opciones(body))).status).toBe(400);
    expect(registrar).not.toHaveBeenCalled();
  });
  it('valida la instalación y elimina con la identidad y sesión actuales', async () => {
    expect((await fetch(`${base}/invalida`, opciones({ token: 'fcm', plataforma: 'android' }))).status).toBe(400);
    const respuesta = await fetch(`${base}/${id}`, { method: 'DELETE', headers: { Authorization: 'Bearer valida' } });
    expect(respuesta.status).toBe(204);
    expect(eliminar).toHaveBeenCalledWith('yo', 'valida', id);
  });
  it('conecta y libera el observador sin bloquear al productor', async () => {
    const errores = jest.fn();
    const eventos = new Observable<NotificacionCreada>(errores);
    const encolar = jest.fn().mockRejectedValue(new Error('mongo'));
    const desconectar = conectarPushAndroid(eventos, { encolar });
    const aviso = { usuarioId: 'yo' } as NotificacionCreada;
    eventos.notificar(aviso);
    await new Promise((resolve) => setImmediate(resolve));
    expect(encolar).toHaveBeenCalledWith(aviso);
    expect(errores).toHaveBeenCalledTimes(1);
    desconectar();
    eventos.notificar(aviso);
    await new Promise((resolve) => setImmediate(resolve));
    expect(encolar).toHaveBeenCalledTimes(1);
  });
});
