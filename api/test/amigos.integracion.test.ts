import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { enTransaccion } from '../src/infra/postgres';
import { AmigosRepositorio } from '../src/modulos/amigos/amigos.repositorio';

const postgresUrl = process.env.POSTGRES_URL_TEST;
const integracion = postgresUrl ? describe : describe.skip;

/** CU06: las consultas de AmigosRepositorio contra PostgreSQL real, en un esquema propio que se borra al terminar. */
integracion('CU06 – AmigosRepositorio con PostgreSQL', () => {
  const esquema = `cu06_${randomUUID().replaceAll('-', '')}`;
  const [ana, bruno, carla] = [randomUUID(), randomUUID(), randomUUID()];
  let administrador: Pool;
  let db: Pool;
  let repositorio: AmigosRepositorio;

  beforeAll(async () => {
    const destino = new URL(postgresUrl!);
    if (!['localhost', '127.0.0.1'].includes(destino.hostname) || destino.pathname !== '/faltauno_test') {
      throw new Error('Estas pruebas requieren PostgreSQL faltauno_test en localhost.');
    }
    administrador = new Pool({ connectionString: postgresUrl });
    await administrador.query('CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public');
    await administrador.query('CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public');
    await administrador.query(`CREATE SCHEMA ${esquema}`);
    db = new Pool({ connectionString: postgresUrl, options: `-c search_path=${esquema},public`, max: 4 });
    for (const migracion of ['001_esquema_inicial.sql', '011_cu06_indice_amistad_solicitante.sql']) {
      await db.query(readFileSync(path.resolve(__dirname, '../../db/migrations', migracion), 'utf8'));
    }
    await db.query(
      `INSERT INTO usuario (id, nombre, email, verificado) VALUES ($1, 'Ana', $4, TRUE), ($2, 'Bruno', $5, TRUE), ($3, 'Carla', $6, TRUE)`,
      [ana, bruno, carla, ...['a', 'b', 'c'].map((letra) => `${esquema}-${letra}@test.invalid`)],
    );
    repositorio = new AmigosRepositorio(db);
  }, 30000);

  afterAll(async () => {
    if (db) await db.end();
    if (administrador) {
      await administrador.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
      await administrador.end();
    }
  });

  beforeEach(async () => {
    await db.query('DELETE FROM amistad');
  });

  it('FP pasos 3 y 4 / RN2: crea la solicitud y no permite otra entre el mismo par, en ningún sentido', async () => {
    const creada = await repositorio.crearSolicitud(ana, bruno);
    expect(creada).toMatchObject({ solicitanteId: ana, destinatarioId: bruno, estado: 'pendiente' });

    await expect(repositorio.crearSolicitud(ana, bruno)).resolves.toBeNull();
    await expect(repositorio.crearSolicitud(bruno, ana)).resolves.toBeNull();
    await expect(repositorio.buscarEntre(bruno, ana)).resolves.toMatchObject({ id: creada!.id });
  });

  it('RN2 / RNF-14: si los dos se envían una solicitud a la vez, solo queda una', async () => {
    const resultados = await Promise.all([repositorio.crearSolicitud(ana, carla), repositorio.crearSolicitud(carla, ana)]);
    expect(resultados.filter((r) => r !== null)).toHaveLength(1);
    const cantidad = await db.query<{ n: string }>('SELECT count(*) AS n FROM amistad');
    expect(Number(cantidad.rows[0].n)).toBe(1);
  });

  it('A1 / A3 paso 1: al aceptar, los dos se ven en la lista de amigos, ordenada por nombre', async () => {
    const conBruno = await repositorio.crearSolicitud(ana, bruno);
    const conCarla = await repositorio.crearSolicitud(carla, ana);
    const fecha = new Date('2026-12-19T15:00:00.000Z');
    await repositorio.aceptar(conBruno!.id, fecha);
    await repositorio.aceptar(conCarla!.id, fecha);

    const deAna = await repositorio.listarAmigos(ana, 1, 20);
    expect(deAna.elementos.map((a) => a.usuario.nombre)).toEqual(['Bruno', 'Carla']);
    expect(deAna.elementos[0].amigosDesde).toEqual(fecha);
    await expect(repositorio.listarAmigos(bruno, 1, 20)).resolves.toMatchObject({ elementos: [{ usuario: { id: ana } }] });
  });

  it('listas paginadas: pide una de más para saber si hay otra página', async () => {
    for (const otro of [bruno, carla]) {
      const s = await repositorio.crearSolicitud(otro, ana);
      await repositorio.aceptar(s!.id, new Date());
    }
    await expect(repositorio.listarAmigos(ana, 1, 1)).resolves.toMatchObject({
      elementos: [{ usuario: { id: bruno } }],
      hayMas: true,
    });
    await expect(repositorio.listarAmigos(ana, 2, 1)).resolves.toMatchObject({
      elementos: [{ usuario: { id: carla } }],
      hayMas: false,
    });
  });

  it('A1, A2 y A4 paso 1: recibidas y enviadas solo con pendientes; la cantidad coincide', async () => {
    await repositorio.crearSolicitud(bruno, ana);
    const aceptada = await repositorio.crearSolicitud(ana, carla);
    await repositorio.aceptar(aceptada!.id, new Date()); // ya no es pendiente: no aparece

    const recibidas = await repositorio.listarRecibidas(ana, 1, 20);
    expect(recibidas.elementos.map((s) => s.usuario.id)).toEqual([bruno]);
    await expect(repositorio.contarRecibidas(ana)).resolves.toBe(1);
    await expect(repositorio.listarEnviadas(ana, 1, 20)).resolves.toMatchObject({ elementos: [] });
    await expect(repositorio.listarEnviadas(bruno, 1, 20)).resolves.toMatchObject({ elementos: [{ usuario: { id: ana } }] });
  });

  it('A3 paso 5: elimina solo amistades aceptadas, sin importar quién envió la solicitud', async () => {
    const pendiente = await repositorio.crearSolicitud(ana, bruno);
    await expect(repositorio.eliminarAmistad(bruno, ana)).resolves.toBe(false);
    await repositorio.aceptar(pendiente!.id, new Date());
    await expect(repositorio.eliminarAmistad(bruno, ana)).resolves.toBe(true);
    await expect(repositorio.buscarEntre(ana, bruno)).resolves.toBeNull();
  });

  it('RNF-14: el bloqueo hace que cancelar espere a que termine la aceptación y vea la solicitud ya aceptada', async () => {
    const solicitud = await repositorio.crearSolicitud(ana, bruno);
    let liberarAceptacion!: () => void;
    const aceptacionEnCurso = new Promise<void>((resolve) => (liberarAceptacion = resolve));

    const aceptar = enTransaccion(db, async (tx) => {
      const repo = new AmigosRepositorio(tx);
      await repo.bloquearPorId(solicitud!.id);
      await aceptacionEnCurso; // mantiene el bloqueo mientras la otra transacción intenta leer
      await repo.aceptar(solicitud!.id, new Date());
    });
    // Da tiempo a que la aceptación tome el bloqueo antes de intentar cancelar
    await new Promise((resolve) => setTimeout(resolve, 100));
    const cancelar = enTransaccion(db, (tx) => new AmigosRepositorio(tx).bloquearPorId(solicitud!.id));
    await new Promise((resolve) => setTimeout(resolve, 100));
    liberarAceptacion();

    await aceptar;
    await expect(cancelar).resolves.toMatchObject({ estado: 'aceptada' });
  });
});
