import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { EstadosActividadesRepositorio } from '../src/modulos/estados-actividades/estados-actividades.repositorio';

const postgresUrl = process.env.POSTGRES_URL_TEST;
const integracion = postgresUrl ? describe : describe.skip;

const DIA_MS = 24 * 60 * 60 * 1000;

/** CU41: las consultas de las tareas de estado contra PostgreSQL real, en un esquema propio que se borra al terminar. */
integracion('CU41 – EstadosActividadesRepositorio con PostgreSQL', () => {
  const esquema = `cu41_${randomUUID().replaceAll('-', '')}`;
  const [organizadora, participante] = [randomUUID(), randomUUID()];
  const ahora = new Date();
  let administrador: Pool;
  let db: Pool;
  let repositorio: EstadosActividadesRepositorio;
  let deporteId: number;

  async function crearActividad(estado: string, inicio: Date): Promise<string> {
    const id = randomUUID();
    await db.query(
      `INSERT INTO actividad (id, organizador_id, deporte_id, nombre, fecha_hora_inicio, cupo_maximo, nivel,
                              origen_direccion, origen_lat, origen_lng, destino_direccion, destino_lat, destino_lng,
                              departamento, estado)
       VALUES ($1, $2, $3, $4, $5, 6, 'intermedio', 'Origen', -34.9, -56.1, 'Destino', -34.6, -54.1, 'Rocha', $6)`,
      [id, organizadora, deporteId, `Actividad ${estado}`, inicio, estado],
    );
    return id;
  }

  async function estadoDe(id: string): Promise<{ estado: string; fecha_archivado: Date | null }> {
    const resultado = await db.query<{ estado: string; fecha_archivado: Date | null }>(
      'SELECT estado, fecha_archivado FROM actividad WHERE id = $1',
      [id],
    );
    return resultado.rows[0];
  }

  beforeAll(async () => {
    const destino = new URL(postgresUrl!);
    if (!['localhost', '127.0.0.1'].includes(destino.hostname) || destino.pathname !== '/faltauno_test') {
      throw new Error('Estas pruebas requieren PostgreSQL faltauno_test en localhost.');
    }
    administrador = new Pool({ connectionString: postgresUrl });
    await administrador.query('CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public');
    await administrador.query('CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public');
    await administrador.query(`CREATE SCHEMA ${esquema}`);
    db = new Pool({ connectionString: postgresUrl, options: `-c search_path=${esquema},public`, max: 2 });
    for (const migracion of [
      '001_esquema_inicial.sql',
      '003_indice_participacion_actividad.sql',
      '013_cu31_historico_de_participaciones.sql',
    ]) {
      await db.query(readFileSync(path.resolve(__dirname, '../../db/migrations', migracion), 'utf8'));
    }
    await db.query(
      `INSERT INTO usuario (id, nombre, email, verificado) VALUES ($1, 'Carla', $3, TRUE), ($2, 'Elian', $4, TRUE)`,
      [organizadora, participante, `${esquema}-c@test.invalid`, `${esquema}-e@test.invalid`],
    );
    const deporte = await db.query<{ id: number }>("INSERT INTO deporte (nombre) VALUES ('Surf') RETURNING id");
    deporteId = deporte.rows[0].id;
    repositorio = new EstadosActividadesRepositorio(db);
  }, 30000);

  afterAll(async () => {
    if (db) await db.end();
    if (administrador) {
      await administrador.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
      await administrador.end();
    }
  });

  it('paso 2, RN2 y RN5: busca las Programadas con el inicio cumplido, aunque haga mucho, y no las futuras ni las canceladas', async () => {
    const cumplida = await crearActividad('programada', new Date(ahora.getTime() - 60_000));
    const muyAtrasada = await crearActividad('programada', new Date(ahora.getTime() - 30 * DIA_MS));
    const futura = await crearActividad('programada', new Date(ahora.getTime() + DIA_MS));
    const cancelada = await crearActividad('cancelada', new Date(ahora.getTime() - 60_000));

    const encontradas = await repositorio.buscarParaIniciar(ahora);

    expect(encontradas).toEqual(expect.arrayContaining([cumplida, muyAtrasada]));
    expect(encontradas).not.toContain(futura);
    expect(encontradas).not.toContain(cancelada);
  });

  it('paso 3, E1, E2 y RN6: el cambio a Iniciada se aplica una sola vez y nunca a una cancelada', async () => {
    const id = await crearActividad('programada', new Date(ahora.getTime() - 60_000));
    const cancelada = await crearActividad('cancelada', new Date(ahora.getTime() - 60_000));

    const [primera, segunda] = await Promise.all([repositorio.iniciar(id, ahora), repositorio.iniciar(id, ahora)]);

    expect([primera, segunda].filter(Boolean)).toHaveLength(1);
    expect((await estadoDe(id)).estado).toBe('iniciada');
    await expect(repositorio.iniciar(cancelada, ahora)).resolves.toBe(false);
    expect((await estadoDe(cancelada)).estado).toBe('cancelada');
  });

  it('paso 6 y RN3: busca las Iniciadas con 14 días o más, no las más recientes', async () => {
    const vencida = await crearActividad('iniciada', new Date(ahora.getTime() - 14 * DIA_MS));
    const reciente = await crearActividad('iniciada', new Date(ahora.getTime() - 13 * DIA_MS));

    const encontradas = await repositorio.buscarParaArchivar(ahora);

    expect(encontradas).toContain(vencida);
    expect(encontradas).not.toContain(reciente);
  });

  it('paso 7, E1, E2 y RN4: archiva una sola vez, guarda la fecha y no toca las ya archivadas', async () => {
    const id = await crearActividad('iniciada', new Date(ahora.getTime() - 15 * DIA_MS));

    await expect(repositorio.archivar(id, ahora)).resolves.toBe('Actividad iniciada');
    await expect(repositorio.archivar(id, ahora)).resolves.toBeNull();
    const guardada = await estadoDe(id);
    expect(guardada.estado).toBe('archivada');
    expect(guardada.fecha_archivado?.getTime()).toBe(ahora.getTime());
  });

  it('paso 7: vencen las invitaciones pendientes y avisa a los participantes registrados', async () => {
    const id = await crearActividad('iniciada', new Date(ahora.getTime() - 15 * DIA_MS));
    await db.query(
      `INSERT INTO participacion (actividad_id, usuario_id, es_organizador, fecha_union) VALUES
         ($1, $2, TRUE, now() - interval '2 days'), ($1, $3, FALSE, now() - interval '1 day'), ($1, NULL, FALSE, now())`,
      [id, organizadora, participante],
    );
    await db.query(
      `INSERT INTO invitacion (actividad_id, remitente_id, invitado_id, estado) VALUES
         ($1, $2, $3, 'pendiente'), ($1, $3, $2, 'aceptada')`,
      [id, organizadora, participante],
    );

    await repositorio.vencerInvitacionesPendientes(id);

    const invitaciones = await db.query<{ estado: string }>(
      'SELECT estado FROM invitacion WHERE actividad_id = $1 ORDER BY estado',
      [id],
    );
    expect(invitaciones.rows.map((fila) => fila.estado)).toEqual(['aceptada', 'vencida']);
    await expect(repositorio.buscarParticipantes(id)).resolves.toEqual([organizadora, participante]);
  });
});
