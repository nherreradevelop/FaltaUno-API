import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { UsuariosRepositorio, type BusquedaDeUsuarios } from '../src/modulos/usuarios/usuarios.repositorio';

const postgresUrl = process.env.POSTGRES_URL_TEST;
const integracion = postgresUrl ? describe : describe.skip;

/** CU30: la consulta de búsqueda contra PostgreSQL real, en un esquema propio que se borra al terminar. */
integracion('CU30 – búsqueda de usuarios con PostgreSQL', () => {
  const esquema = `cu30_${randomUUID().replaceAll('-', '')}`;
  const yo = randomUUID();
  const ids: Record<string, string> = {};
  let administrador: Pool;
  let db: Pool;
  let repositorio: UsuariosRepositorio;

  function buscar(texto: string, cambios: Partial<BusquedaDeUsuarios> = {}) {
    return repositorio.buscarPorNombre({ usuarioId: yo, texto, deportes: [], pagina: 1, tamano: 20, ...cambios });
  }

  async function crearUsuario(nombre: string, opciones: { verificado?: boolean } = {}) {
    const id = randomUUID();
    ids[nombre] = id;
    await db.query(`INSERT INTO usuario (id, nombre, email, verificado) VALUES ($1, $2, $3, $4)`, [
      id,
      nombre,
      `${esquema}-${id}@test.invalid`,
      opciones.verificado ?? true,
    ]);
    return id;
  }

  beforeAll(async () => {
    const destino = new URL(postgresUrl!);
    if (!['localhost', '127.0.0.1'].includes(destino.hostname) || destino.pathname !== '/faltauno_test') {
      throw new Error('Estas pruebas requieren PostgreSQL faltauno_test en localhost.');
    }
    administrador = new Pool({ connectionString: postgresUrl });
    await administrador.query('CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public');
    await administrador.query('CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public');
    await administrador.query('CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public');
    await administrador.query(`CREATE SCHEMA ${esquema}`);
    db = new Pool({ connectionString: postgresUrl, options: `-c search_path=${esquema},public`, max: 4 });
    for (const migracion of [
      '001_esquema_inicial.sql',
      '011_cu06_indice_amistad_solicitante.sql',
      '012_cu30_indice_busqueda_usuarios.sql',
    ]) {
      await db.query(readFileSync(path.resolve(__dirname, '../../db/migrations', migracion), 'utf8'));
    }
    await db.query(`INSERT INTO usuario (id, nombre, email, verificado) VALUES ($1, 'Ana Yo', $2, TRUE)`, [
      yo,
      `${esquema}-yo@test.invalid`,
    ]);
    await crearUsuario('Ana');
    await crearUsuario('Anabel Pérez');
    await crearUsuario('Juliana Ríos');
    await crearUsuario('María Ana Gómez');
    await crearUsuario('Ana Sin Verificar', { verificado: false });
    // RN4 (cuentas cerradas): la consulta filtra estado = 'activo', pero hoy 'cierre_pendiente' no entra en
    // usuario.estado VARCHAR(10) (error de esquema conocido, se corrige con el CU33), así que no se puede cargar acá.
    await crearUsuario('Ciento_Por%Ciento');
    await crearUsuario('Cientos Porcentaje');
    await db.query(
      `INSERT INTO deporte (id, nombre, activo) VALUES (901, 'Surf prueba', TRUE), (902, 'Remo prueba', FALSE), (903, 'Tenis prueba', TRUE)`,
    );
    await db.query(`INSERT INTO usuario_deporte (usuario_id, deporte_id) VALUES ($1, 901), ($1, 902), ($2, 903)`, [
      ids['Anabel Pérez'],
      ids['Juliana Ríos'],
    ]);
    repositorio = new UsuariosRepositorio(db);
  }, 30000);

  afterAll(async () => {
    if (db) await db.end();
    if (administrador) {
      await administrador.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
      await administrador.end();
    }
  });

  it('RN1 / RN5: sin mayúsculas ni tildes, y ordenado por coincidencia: exacto, empieza, palabra, contiene', async () => {
    const { usuarios } = await buscar('ANÁ');
    expect(usuarios.map((u) => u.nombre)).toEqual(['Ana', 'Anabel Pérez', 'María Ana Gómez', 'Juliana Ríos']);
    // La tilde también se ignora cuando está en el nombre guardado
    expect((await buscar('perez')).usuarios.map((u) => u.nombre)).toEqual(['Anabel Pérez']);
  });

  it('RN3 / RN4: no aparecen quien busca ni las cuentas sin verificar', async () => {
    const nombres = (await buscar('ana')).usuarios.map((u) => u.nombre);
    expect(nombres).not.toEqual(expect.arrayContaining(['Ana Yo']));
    expect(nombres).not.toContain('Ana Sin Verificar');
  });

  it('FP paso 7 / RN2: trae deportes activos y valoración promedio con 2 decimales, sin el correo', async () => {
    const actividad = randomUUID();
    await db.query(
      `INSERT INTO actividad (id, organizador_id, deporte_id, nombre, fecha_hora_inicio, cupo_maximo, nivel,
         origen_direccion, origen_lat, origen_lng, destino_direccion, destino_lat, destino_lng, departamento)
       VALUES ($1, $2, 901, 'Prueba', now(), 4, 'principiante', 'A', 0, 0, 'B', 0, 0, 'Rocha')`,
      [actividad, yo],
    );
    await db.query(
      `INSERT INTO valoracion (actividad_id, evaluador_id, evaluado_id, puntaje) VALUES ($1, $2, $3, 5), ($1, $4, $3, 4), ($1, $5, $3, 4)`,
      [actividad, yo, ids['Anabel Pérez'], ids['Ana'], ids['Juliana Ríos']],
    );
    const anabel = (await buscar('anabel')).usuarios[0];
    expect(anabel).toEqual({
      id: ids['Anabel Pérez'],
      nombre: 'Anabel Pérez',
      fotoUrl: null,
      deportes: [{ id: 901, nombre: 'Surf prueba' }],
      valoracionPromedio: 4.33,
      relacion: 'ninguna',
    });
    expect(anabel).not.toHaveProperty('email');
    expect((await buscar('juliana')).usuarios[0].valoracionPromedio).toBeNull();
  });

  it('A1: filtra por los que practican al menos uno de los deportes (un deporte inactivo no cuenta)', async () => {
    expect((await buscar('an', { deportes: [903] })).usuarios.map((u) => u.nombre)).toEqual(['Juliana Ríos']);
    expect((await buscar('an', { deportes: [901, 903] })).usuarios.map((u) => u.nombre)).toEqual([
      'Anabel Pérez',
      'Juliana Ríos',
    ]);
    expect((await buscar('an', { deportes: [902] })).usuarios).toEqual([]);
  });

  it('FP paso 7: indica si ya son amigos o si hay una solicitud pendiente en cada sentido', async () => {
    await db.query(
      `INSERT INTO amistad (solicitante_id, destinatario_id, estado) VALUES ($1, $2, 'aceptada'), ($1, $3, 'pendiente'), ($4, $1, 'pendiente')`,
      [yo, ids['Ana'], ids['Anabel Pérez'], ids['María Ana Gómez']],
    );
    const porNombre = Object.fromEntries((await buscar('ana')).usuarios.map((u) => [u.nombre, u.relacion]));
    expect(porNombre).toEqual({
      Ana: 'amigos',
      'Anabel Pérez': 'solicitudEnviada',
      'María Ana Gómez': 'solicitudRecibida',
      'Juliana Ríos': 'ninguna',
    });
    await db.query('DELETE FROM amistad');
  });

  it('un % o _ escrito se busca literal, no como comodín', async () => {
    expect((await buscar('o_po')).usuarios.map((u) => u.nombre)).toEqual(['Ciento_Por%Ciento']);
    expect((await buscar('r%c')).usuarios.map((u) => u.nombre)).toEqual(['Ciento_Por%Ciento']);
  });

  it('E1 / RN5: sin coincidencias devuelve vacío; la paginación indica si hay más', async () => {
    await expect(buscar('zzzz')).resolves.toEqual({ usuarios: [], hayMas: false });
    const primera = await buscar('ana', { tamano: 2 });
    const segunda = await buscar('ana', { tamano: 2, pagina: 2 });
    expect(primera.usuarios.map((u) => u.nombre)).toEqual(['Ana', 'Anabel Pérez']);
    expect(primera.hayMas).toBe(true);
    expect(segunda.usuarios.map((u) => u.nombre)).toEqual(['María Ana Gómez', 'Juliana Ríos']);
    expect(segunda.hayMas).toBe(false);
  });
});
