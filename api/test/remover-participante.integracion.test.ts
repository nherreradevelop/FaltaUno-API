import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import Redis from 'ioredis';
import type { Db } from 'mongodb';
import { Pool } from 'pg';
import { crearApp } from '../src/app';
import { leerConfig } from '../src/config/env';
import { logger } from '../src/infra/logger';
import { VerificadorGoogle } from '../src/infra/oauth';
import { crearEventosDeActividades, type ParticipanteRemovido } from '../src/modulos/actividades/actividades.eventos';
import { crearEventosDeAmigos } from '../src/modulos/amigos/amigos.eventos';
import { SesionesRepositorio } from '../src/modulos/auth/sesiones.repositorio';
import type { NotificacionesServicio } from '../src/modulos/notificaciones/notificaciones.servicio';

const postgresUrl = process.env.POSTGRES_URL_TEST;
const redisUrl = process.env.REDIS_URL_TEST;
const integracion = postgresUrl && redisUrl ? describe : describe.skip;

/** Solo bases de pruebas locales; nunca ejecuta DDL en la base compartida. */
integracion('CU31 HTTP + PostgreSQL + Redis reales', () => {
  const esquema = `cu31_${randomUUID().replaceAll('-', '')}`;
  const organizador = randomUUID();
  const usuarios = [randomUUID(), randomUUID(), randomUUID()];
  const tokens: string[] = [];
  const eventosRecibidos: ParticipanteRemovido[] = [];
  let tokenOrganizador: string;
  let db: Pool;
  let administrador: Pool;
  let redis: Redis;
  let sesiones: SesionesRepositorio;
  let servidor: Server;
  let url: string;
  let deporteId: number;

  beforeAll(async () => {
    const pgDestino = new URL(postgresUrl!);
    const redisDestino = new URL(redisUrl!);
    if (
      !['localhost', '127.0.0.1'].includes(pgDestino.hostname) ||
      pgDestino.pathname !== '/faltauno_test' ||
      !['localhost', '127.0.0.1'].includes(redisDestino.hostname)
    ) {
      throw new Error('Estas pruebas requieren PostgreSQL faltauno_test y Redis en localhost.');
    }
    administrador = new Pool({ connectionString: postgresUrl });
    await administrador.query('CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public');
    await administrador.query('CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public');
    await administrador.query(`CREATE SCHEMA ${esquema}`);
    db = new Pool({ connectionString: postgresUrl, options: `-c search_path=${esquema},public`, max: 6 });
    await db.query(readFileSync(path.resolve(__dirname, '../../db/migrations/001_esquema_inicial.sql'), 'utf8'));
    await db.query(
      readFileSync(path.resolve(__dirname, '../../db/migrations/013_cu31_historico_de_participaciones.sql'), 'utf8'),
    );
    // CU11 RN16, CU12 y CU31 RN9: cambiar quiénes participan recalcula los gastos
    for (const migracion of [
      '005_cu23_cu24_cu25_gastos.sql',
      '006_notificaciones_gastos.sql',
      '007_cu26_pagos.sql',
      '014_cu34_gastos_en_cualquier_momento.sql',
    ]) {
      await db.query(readFileSync(path.resolve(__dirname, '../../db/migrations', migracion), 'utf8'));
    }
    await db.query(
      readFileSync(path.resolve(__dirname, '../../db/migrations/004_cu10_origen_opcional_destino_provisional.sql'), 'utf8'),
    );
    // Las usa el detalle (CU09): pronóstico compartido e ícono del deporte
    for (const migracion of ['008_cu15_informe_pronostico_compartido.sql', '010_deporte_icono.sql']) {
      const sql = readFileSync(path.resolve(__dirname, '../../db/migrations', migracion), 'utf8');
      await db.query(sql.replaceAll('public.', `${esquema}.`));
    }
    for (const [indice, id] of [organizador, ...usuarios].entries()) {
      await db.query('INSERT INTO usuario (id, nombre, email, verificado) VALUES ($1, $2, $3, TRUE)', [
        id,
        `Prueba CU31 ${indice}`,
        `${esquema}_${indice}@test.invalid`,
      ]);
    }
    deporteId = (await db.query<{ id: number }>("INSERT INTO deporte (nombre) VALUES ('Surf') RETURNING id")).rows[0].id;

    redis = new Redis(redisUrl!);
    sesiones = new SesionesRepositorio(redis, 1);
    for (const id of usuarios) {
      tokens.push((await sesiones.crear(id)).token);
    }
    tokenOrganizador = (await sesiones.crear(organizador)).token;
    const config = leerConfig({
      NODE_ENV: 'test',
      POSTGRES_URL: postgresUrl,
      REDIS_URL: redisUrl,
      SESION_DIAS: '1',
      LOGIN_MAX_INTENTOS: '5',
      LOGIN_BLOQUEO_MINUTOS: '15',
      LIMITE_AUTH_SOLICITUDES: '100',
      LIMITE_AUTH_VENTANA_MINUTOS: '1',
      CORS_ORIGENES: 'http://localhost:5173',
      GOOGLE_MAPS_API_KEY: 'clave-falsa-exclusiva-de-prueba',
      ACTIVIDAD_DESTINO_PROVISIONAL_LAT: '-34.47',
      ACTIVIDAD_DESTINO_PROVISIONAL_LNG: '-57.84',
      ACTIVIDAD_DESTINO_PROVISIONAL_DEPARTAMENTO: 'Colonia',
      MONGO_URL: 'mongodb://localhost:27017',
    });
    const eventosActividades = crearEventosDeActividades(logger);
    eventosActividades.participanteRemovido.suscribir((evento) => {
      eventosRecibidos.push(evento);
    });
    const app = crearApp({
      config,
      db,
      redis,
      // El aviso al removido (CU40) se prueba aparte: acá se verifica el evento que lo dispara
      mongo: {} as Db,
      sesiones,
      logger,
      verificadorGoogle: new VerificadorGoogle([], logger),
      notificaciones: {} as NotificacionesServicio,
      eventosActividades,
      eventosAmigos: crearEventosDeAmigos(logger),
    });
    servidor = await new Promise<Server>((resolve) => {
      const activo = app.listen(0, '127.0.0.1', () => resolve(activo));
    });
    url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api/actividades`;
  }, 30000);

  afterAll(async () => {
    if (servidor) await new Promise<void>((resolve, reject) => servidor.close((error) => (error ? reject(error) : resolve())));
    if (redis) {
      for (const id of [organizador, ...usuarios]) await sesiones.cerrarTodas(id);
      await redis.quit();
    }
    if (db) await db.end();
    if (administrador) {
      await administrador.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
      await administrador.end();
    }
  });

  /** Actividad programada para pasado mañana, con el organizador ya anotado (CU10 paso 10, RN6). */
  async function crearActividad(cupoMaximo: number): Promise<string> {
    const actividad = await db.query<{ id: string }>(
      `INSERT INTO actividad (organizador_id, deporte_id, nombre, fecha_hora_inicio, cupo_maximo, nivel,
         destino_direccion, destino_lat, destino_lng, departamento)
       VALUES ($1, $2, 'Surf CU31', now() + interval '2 days', $3, 'intermedio', 'Playa', -34.6, -54.1, 'Rocha')
       RETURNING id`,
      [organizador, deporteId, cupoMaximo],
    );
    const id = actividad.rows[0].id;
    await db.query('INSERT INTO participacion (actividad_id, usuario_id, es_organizador) VALUES ($1, $2, TRUE)', [
      id,
      organizador,
    ]);
    return id;
  }

  async function unirse(actividadId: string, token: string, invitados: string[] = []) {
    const respuesta = await fetch(`${url}/${actividadId}/participantes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ tieneVehiculo: false, lugaresVehiculo: null, invitados }),
    });
    return { estado: respuesta.status, cuerpo: (await respuesta.json()) as Record<string, unknown> };
  }

  async function cuposOcupados(actividadId: string): Promise<number> {
    const resultado = await db.query<{ ocupados: number }>(
      `SELECT (SELECT count(*)::int FROM participacion WHERE actividad_id = $1 AND fecha_salida IS NULL)
            + (SELECT count(*)::int FROM invitado_externo ie JOIN participacion p ON p.id = ie.participacion_id
               WHERE p.actividad_id = $1 AND p.fecha_salida IS NULL) AS ocupados`,
      [actividadId],
    );
    return resultado.rows[0].ocupados;
  }

  async function remover(actividadId: string, usuarioId: string, token: string, cuerpo?: Record<string, unknown>) {
    const respuesta = await fetch(`${url}/${actividadId}/participantes/${usuarioId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    return { estado: respuesta.status, cuerpo: (await respuesta.json()) as Record<string, unknown> };
  }

  async function invitadosDe(actividadId: string): Promise<number> {
    const resultado = await db.query<{ cantidad: number }>(
      `SELECT count(*)::int AS cantidad FROM invitado_externo ie JOIN participacion p ON p.id = ie.participacion_id
       WHERE p.actividad_id = $1 AND p.fecha_salida IS NULL`,
      [actividadId],
    );
    return resultado.rows[0].cantidad;
  }

  it('FP y RN4: quita al participante y a sus invitados, libera sus cupos y emite el aviso con el motivo', async () => {
    const actividadId = await crearActividad(6);
    expect((await unirse(actividadId, tokens[0], ['Ana', 'Luis'])).estado).toBe(201);
    expect(await cuposOcupados(actividadId)).toBe(4);

    const respuesta = await remover(actividadId, usuarios[0], tokenOrganizador, { motivo: 'Se armó el equipo fijo' });

    expect(respuesta).toEqual({ estado: 200, cuerpo: { actividadId, cupoMaximo: 6, cuposOcupados: 1, cuposLibres: 5 } });
    expect(await cuposOcupados(actividadId)).toBe(1);
    expect(await invitadosDe(actividadId)).toBe(0);
    await new Promise((resolve) => setImmediate(resolve));
    expect(eventosRecibidos).toContainEqual({
      actividadId,
      nombreActividad: 'Surf CU31',
      usuarioId: usuarios[0],
      motivo: 'Se armó el equipo fijo',
      cuposLiberados: 3,
    });
  });

  it('Sin cuerpo: el motivo es opcional', async () => {
    const actividadId = await crearActividad(6);
    await unirse(actividadId, tokens[1]);
    expect((await remover(actividadId, usuarios[1], tokenOrganizador)).estado).toBe(200);
  });

  it('E1 y RNF-10: repetir la remoción responde PARTICIPANTE_NO_ENCONTRADO sin cambiar nada', async () => {
    const actividadId = await crearActividad(6);
    await unirse(actividadId, tokens[0]);
    await remover(actividadId, usuarios[0], tokenOrganizador);
    const repetida = await remover(actividadId, usuarios[0], tokenOrganizador);
    expect(repetida).toMatchObject({ estado: 409, cuerpo: { error: { codigo: 'PARTICIPANTE_NO_ENCONTRADO' } } });
    expect(await cuposOcupados(actividadId)).toBe(1);
  });

  it('RNF-14: dos remociones a la vez del mismo participante → una sola se aplica', async () => {
    const actividadId = await crearActividad(6);
    await unirse(actividadId, tokens[2], ['Invitada']);
    const respuestas = await Promise.all([
      remover(actividadId, usuarios[2], tokenOrganizador),
      remover(actividadId, usuarios[2], tokenOrganizador),
    ]);
    expect(respuestas.map((respuesta) => respuesta.estado).sort()).toEqual([200, 409]);
    expect(await cuposOcupados(actividadId)).toBe(1);
  });

  it('RN1 / RNF-24: un participante no puede remover a otro', async () => {
    const actividadId = await crearActividad(6);
    await unirse(actividadId, tokens[0]);
    await unirse(actividadId, tokens[1]);
    const respuesta = await remover(actividadId, usuarios[1], tokens[0]);
    expect(respuesta).toMatchObject({ estado: 403, cuerpo: { error: { codigo: 'SOLO_ORGANIZADOR' } } });
    expect(await cuposOcupados(actividadId)).toBe(3);
  });

  it('E3 / RN3: el organizador no puede removerse a sí mismo', async () => {
    const actividadId = await crearActividad(6);
    const respuesta = await remover(actividadId, organizador, tokenOrganizador);
    expect(respuesta).toMatchObject({ estado: 409, cuerpo: { error: { codigo: 'NO_SE_PUEDE_REMOVER_ORGANIZADOR' } } });
    expect(await cuposOcupados(actividadId)).toBe(1);
  });

  it('E2 / RN2: con la actividad iniciada no se puede remover', async () => {
    const actividadId = await crearActividad(6);
    await unirse(actividadId, tokens[0]);
    await db.query("UPDATE actividad SET estado = 'iniciada' WHERE id = $1", [actividadId]);
    const respuesta = await remover(actividadId, usuarios[0], tokenOrganizador);
    expect(respuesta).toMatchObject({ estado: 409, cuerpo: { error: { codigo: 'ACTIVIDAD_NO_ADMITE_CAMBIOS' } } });
    expect(await cuposOcupados(actividadId)).toBe(2);
  });

  it('Motivo de más de 200 caracteres → 400 y no cambia nada', async () => {
    const actividadId = await crearActividad(6);
    await unirse(actividadId, tokens[0]);
    const respuesta = await remover(actividadId, usuarios[0], tokenOrganizador, { motivo: 'a'.repeat(201) });
    expect(respuesta).toMatchObject({ estado: 400, cuerpo: { error: { codigo: 'DATOS_INVALIDOS' } } });
    expect(await cuposOcupados(actividadId)).toBe(2);
  });

  it('RN7: la persona removida puede volver a unirse si hay cupo', async () => {
    const actividadId = await crearActividad(6);
    await unirse(actividadId, tokens[1]);
    await remover(actividadId, usuarios[1], tokenOrganizador);
    expect((await unirse(actividadId, tokens[1])).estado).toBe(201);
  });

  /** Todas las participaciones de una persona en la actividad, vigentes o no, de la más vieja a la más nueva. */
  async function historicoDe(actividadId: string, usuarioId: string) {
    const resultado = await db.query<{ salio: boolean; motivo_salida: string | null; invitados: number }>(
      `SELECT p.fecha_salida IS NOT NULL AS salio, p.motivo_salida,
              (SELECT count(*)::int FROM invitado_externo ie WHERE ie.participacion_id = p.id) AS invitados
       FROM participacion p WHERE p.actividad_id = $1 AND p.usuario_id = $2 ORDER BY p.fecha_union`,
      [actividadId, usuarioId],
    );
    return resultado.rows;
  }

  it('Histórico: la participación queda con fecha y motivo de salida, y cada vuelta es una fila nueva', async () => {
    const actividadId = await crearActividad(6);
    await unirse(actividadId, tokens[0], ['Ana']);
    await remover(actividadId, usuarios[0], tokenOrganizador, { motivo: 'Cambio de planes' });
    await unirse(actividadId, tokens[0]);
    await remover(actividadId, usuarios[0], tokenOrganizador);
    expect((await unirse(actividadId, tokens[0])).estado).toBe(201);

    expect(await historicoDe(actividadId, usuarios[0])).toEqual([
      { salio: true, motivo_salida: 'Cambio de planes', invitados: 1 },
      { salio: true, motivo_salida: null, invitados: 0 },
      { salio: false, motivo_salida: null, invitados: 0 },
    ]);
    expect(await cuposOcupados(actividadId)).toBe(2);
  });

  it('CU11 RN2: con el histórico, sigue sin poder estar dos veces a la vez', async () => {
    const actividadId = await crearActividad(6);
    await unirse(actividadId, tokens[0]);
    expect((await unirse(actividadId, tokens[0])).estado).toBe(409);
    await expect(
      db.query('INSERT INTO participacion (actividad_id, usuario_id) VALUES ($1, $2)', [actividadId, usuarios[0]]),
    ).rejects.toThrow('uk_participacion');
  });

  it('Quien salió deja de ver la actividad como propia: detalle, lista de participantes y Mis actividades', async () => {
    const actividadId = await crearActividad(6);
    await unirse(actividadId, tokens[2], ['Invitada']);
    await remover(actividadId, usuarios[2], tokenOrganizador, { motivo: 'Prueba' });

    const consultar = async (ruta: string) => {
      const respuesta = await fetch(`${url}${ruta}`, { headers: { Authorization: `Bearer ${tokens[2]}` } });
      return (await respuesta.json()) as Record<string, unknown>;
    };
    expect(await consultar(`/${actividadId}`)).toMatchObject({ miRol: 'ninguno', cuposOcupados: 1, silenciada: null });
    const lista = (await consultar(`/${actividadId}/participantes`)) as { participantes: unknown[] };
    expect(lista.participantes).toHaveLength(1);
    const propias = (await consultar('/mias?pagina=1&estado=programada')) as { actividades: { id: string }[] };
    expect(propias.actividades.map((actividad) => actividad.id)).not.toContain(actividadId);
  });
});
