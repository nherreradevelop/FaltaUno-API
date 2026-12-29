import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { enTransaccion } from '../src/infra/postgres';
import { crearEventosDeActividades } from '../src/modulos/actividades/actividades.eventos';
import { ActividadesRepositorio } from '../src/modulos/actividades/actividades.repositorio';
import { SalirActividadServicio } from '../src/modulos/actividades/salir-actividad.servicio';
import { ComprobantesRepositorio } from '../src/modulos/comprobantes/comprobantes.repositorio';
import { ComprobantesServicio } from '../src/modulos/comprobantes/comprobantes.servicio';
import type { DatosGasto } from '../src/modulos/gastos/gastos.dto';
import { GastosRepositorio } from '../src/modulos/gastos/gastos.repositorio';
import { GastosServicio } from '../src/modulos/gastos/gastos.servicio';
import { MovimientosRepositorio } from '../src/modulos/gastos/movimientos.repositorio';
import { MovimientosServicio } from '../src/modulos/gastos/movimientos.servicio';
import { RepartoRepositorio } from '../src/modulos/gastos/reparto.repositorio';
import { PagosRepositorio } from '../src/modulos/pagos/pagos.repositorio';
import { PagosServicio } from '../src/modulos/pagos/pagos.servicio';

/** CU11 RN16, CU12 V2, CU23–CU26 V2 y CU34 V2 contra PostgreSQL real, en un esquema aislado. */
const destino = process.env.POSTGRES_URL_TEST;
const integracion = destino ? describe : describe.skip;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

integracion('Reparto entre todos, comprobantes y salida (SQL real)', () => {
  const esquema = `salida_${randomUUID().replaceAll('-', '')}`;
  const [ana, bruno, camila, dario] = Array.from({ length: 4 }, () => randomUUID()); // Ana organiza
  let admin: Pool;
  let db: Pool;
  let actividad: string;
  /** usuario → participación en la actividad de cada prueba */
  let participacion: Record<string, string>;
  let gastos: GastosServicio;
  let pagos: PagosServicio;
  let salida: SalirActividadServicio;
  let movimientos: MovimientosServicio;
  let comprobantes: ComprobantesServicio;

  beforeAll(async () => {
    const url = new URL(destino!);
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/faltauno_test')
      throw new Error('Estas pruebas requieren faltauno_test en localhost.');
    admin = new Pool({ connectionString: destino });
    await admin.query('CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public');
    await admin.query(`CREATE SCHEMA ${esquema}`);
    db = new Pool({ connectionString: destino, options: `-c search_path=${esquema},public`, max: 6 });
    for (const migracion of [
      '001_esquema_inicial.sql',
      '013_cu31_historico_de_participaciones.sql',
      '004_cu10_origen_opcional_destino_provisional.sql',
      '005_cu23_cu24_cu25_gastos.sql',
      '006_notificaciones_gastos.sql',
      '007_cu26_pagos.sql',
      '014_cu34_gastos_en_cualquier_momento.sql',
    ])
      await db.query(readFileSync(path.resolve(__dirname, '../../db/migrations', migracion), 'utf8'));
    await db.query("INSERT INTO deporte(id,nombre) VALUES(1,'Trekking')");
    for (const [usuario, nombre] of [
      [ana, 'Ana'],
      [bruno, 'Bruno'],
      [camila, 'Camila'],
      [dario, 'Darío'],
    ])
      await db.query('INSERT INTO usuario(id,nombre,email,verificado) VALUES($1,$2,$3,true)', [
        usuario,
        nombre,
        `${usuario}@test.invalid`,
      ]);

    const logger = { error: jest.fn() };
    gastos = new GastosServicio({
      repositorio: new GastosRepositorio(db),
      transaccion: (operacion) => enTransaccion(db, (tx) => operacion(new GastosRepositorio(tx))),
      alFallarAuditoria: () => undefined,
    });
    pagos = new PagosServicio({
      repositorio: new PagosRepositorio(db),
      transaccion: (operacion) => enTransaccion(db, (tx) => operacion(new PagosRepositorio(tx))),
      alFallarAuditoria: () => undefined,
    });
    salida = new SalirActividadServicio({
      transaccion: (operacion) =>
        enTransaccion(db, (tx) =>
          operacion({
            actividades: new ActividadesRepositorio(tx),
            gastos: new GastosRepositorio(tx),
            reparto: new RepartoRepositorio(tx),
          }),
        ),
      eventos: crearEventosDeActividades(logger),
      estados: { iniciarSiCorresponde: async () => false },
      logger,
    });
    movimientos = new MovimientosServicio({
      transaccion: (operacion) => enTransaccion(db, (tx) => operacion(new MovimientosRepositorio(tx))),
    });
    comprobantes = new ComprobantesServicio({
      comprobantes: new ComprobantesRepositorio(db),
      gastos: new GastosRepositorio(db),
    });
  });

  afterAll(async () => {
    await db?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${esquema} CASCADE`);
    await admin?.end();
  });

  async function preparar(estado: string, usuarios: string[] = [ana, bruno, camila], comprobanteObligatorio = false) {
    actividad = randomUUID();
    const inicio = estado === 'iniciada' ? "now() - interval '1 day'" : "now() + interval '3 days'";
    await db.query(
      `INSERT INTO actividad(id,organizador_id,deporte_id,nombre,fecha_hora_inicio,cupo_maximo,nivel,destino_direccion,destino_lat,
        destino_lng,departamento,estado,comprobante_obligatorio)
       VALUES($1,$2,1,'Trekking',${inicio},8,'principiante','Cerro',-34,-55,'Lavalleja',$3,$4)`,
      [actividad, ana, estado, comprobanteObligatorio],
    );
    participacion = {};
    for (const usuario of usuarios) participacion[usuario] = await sumar(usuario);
  }

  async function sumar(usuario: string): Promise<string> {
    const r = await db.query<{ id: string }>(
      'INSERT INTO participacion(actividad_id,usuario_id,es_organizador) VALUES($1,$2,$3) RETURNING id',
      [actividad, usuario, usuario === ana],
    );
    return r.rows[0].id;
  }

  /** Lo que hace CU11 dentro de su transacción. */
  async function unir(usuario: string) {
    participacion[usuario] = await sumar(usuario);
    await enTransaccion(db, (tx) => new RepartoRepositorio(tx).recalcular(actividad, participacion[usuario], 'union'));
  }

  const cargar = (usuario: string, cambios: Partial<DatosGasto> = {}) =>
    gastos.ejecutar(usuario, actividad, randomUUID(), 'registrar', {
      concepto: 'Nafta',
      montoCentesimos: 90000,
      pagadorId: `p:${participacion[usuario]}`,
      participantes: [],
      paraTodos: true,
      comprobanteId: null,
      ...cambios,
    });

  const pagar = (deudor: string, acreedor: string, montoCentesimos: number, comprobanteId: string | null = null) =>
    pagos.ejecutar(deudor, actividad, randomUUID(), 'registrar', {
      pagadorId: participacion[deudor],
      receptorId: participacion[acreedor],
      montoCentesimos,
      comprobanteId,
    });

  /** "Bruno→Ana: 300" por cada balance, para comparar de un vistazo. */
  async function saldos(): Promise<string[]> {
    const nombres: Record<string, string> = { [ana]: 'Ana', [bruno]: 'Bruno', [camila]: 'Camila', [dario]: 'Darío' };
    const de = (id: string) => nombres[Object.keys(participacion).find((usuario) => participacion[usuario] === id)!];
    return (await gastos.balances(ana, actividad))
      .map((b) => `${de(b.deudorId)}→${de(b.acreedorId)}: ${b.montoCentesimos / 100}`)
      .sort();
  }

  it('CU23 RN2 y RN8: se carga antes de empezar, entre todos', async () => {
    await preparar('programada');
    const { gasto } = await cargar(ana);
    expect(gasto).toMatchObject({ paraTodos: true, cerrado: false });
    expect(gasto.partes.map((parte) => parte.montoCentesimos)).toEqual([30000, 30000, 30000]);
    expect(await saldos()).toEqual(['Bruno→Ana: 300', 'Camila→Ana: 300']);
  });

  it('CU23 E3 y CU13 RN6: cancelada no admite gastos, pero sí pagos', async () => {
    await preparar('programada');
    await cargar(ana);
    await db.query("UPDATE actividad SET estado='cancelada' WHERE id=$1", [actividad]);
    await expect(cargar(ana)).rejects.toMatchObject({ codigo: 'ACTIVIDAD_NO_ADMITE_GASTOS' });
    await pagar(bruno, ana, 30000);
    expect(await saldos()).toEqual(['Camila→Ana: 300']);
  });

  it('CU11 RN16: unirse vuelve a dividir solo los gastos de todos y deja el movimiento', async () => {
    await preparar('programada');
    await cargar(ana);
    await cargar(ana, {
      concepto: 'Peaje',
      montoCentesimos: 10000,
      paraTodos: false,
      participantes: [`p:${participacion[bruno]}`],
    });
    await pagar(camila, ana, 30000);
    await unir(dario);
    // Nafta pasa a $ 225 cada uno; Camila ya había pagado $ 300 y le quedan $ 75 a favor
    expect(await saldos()).toEqual(['Ana→Camila: 75', 'Bruno→Ana: 325', 'Darío→Ana: 225']);
    const vista = await movimientos.ver(ana, actividad);
    expect(vista.movimientos.map((m) => m.tipo)).toEqual(['recalculo', 'pago', 'gasto', 'gasto']);
    expect(vista.movimientos[0]).toMatchObject({ recalculo: { motivo: 'union', gastosAfectados: 1 } });
    expect(vista).toMatchObject({ totalGastadoCentesimos: 100000, miParteCentesimos: 22500 });
    // CU34 RN1: el pago entre Camila y Ana no lo ve Bruno
    expect((await movimientos.ver(bruno, actividad)).movimientos.map((m) => m.tipo)).toEqual(['recalculo', 'gasto', 'gasto']);
  });

  it('CU12 FP programada: sale sin deudas y su parte se reparte entre quienes quedan', async () => {
    await preparar('programada');
    await cargar(ana);
    const consulta = await salida.consultar(bruno, actividad);
    expect(consulta).toMatchObject({ estado: 'programada', puedeSalir: true, personasQueQuedan: 2 });
    expect(consulta.recalculo).toEqual([{ concepto: 'Nafta', antesCentesimos: 30000, despuesCentesimos: 45000 }]);
    expect(await salida.salir(bruno, actividad)).toMatchObject({ cuposOcupados: 2 });
    expect(await saldos()).toEqual(['Camila→Ana: 450']);
  });

  it('CU12 A2: quien pagó primero indica quién le devolvió la plata, y recién ahí sale', async () => {
    await preparar('programada');
    const { gasto } = await cargar(bruno);
    const antes = await salida.consultar(bruno, actividad);
    expect(antes).toMatchObject({ puedeSalir: false, gastosPorResolver: [{ id: gasto.id, hayOtrosEnElReparto: true }] });
    await expect(salida.salir(bruno, actividad)).rejects.toMatchObject({ codigo: 'SALIDA_CON_PENDIENTES' });
    const despues = await salida.resolverGasto(bruno, actividad, gasto.id, {
      accion: 'devuelto',
      participacionId: participacion[camila],
      version: gasto.version,
    });
    expect(despues).toMatchObject({ puedeSalir: true, gastosPorResolver: [] });
    await salida.salir(bruno, actividad);
    expect(await saldos()).toEqual(['Ana→Camila: 450']);
  });

  it('CU12 A2: también puede eliminar el gasto', async () => {
    await preparar('programada');
    const { gasto } = await cargar(bruno);
    const resultado = await salida.resolverGasto(bruno, actividad, gasto.id, { accion: 'eliminar', version: gasto.version });
    expect(resultado.puedeSalir).toBe(true);
    expect(await saldos()).toEqual([]);
  });

  it('CU12 E3: con un pago adelantado le queda saldo a favor y no puede salir', async () => {
    await preparar('programada');
    await cargar(ana);
    await pagar(bruno, ana, 30000);
    expect(await salida.consultar(bruno, actividad)).toMatchObject({
      puedeSalir: false,
      saldos: [{ participacionId: participacion[ana], montoCentesimos: 30000, debe: false }],
    });
  });

  it('CU12 E2 y RN8: iniciada, no sale hasta tener todo en cero; su parte queda fija', async () => {
    await preparar('iniciada');
    const { gasto } = await cargar(ana);
    expect(await salida.consultar(bruno, actividad)).toMatchObject({
      estado: 'iniciada',
      puedeSalir: false,
      saldos: [{ participacionId: participacion[ana], montoCentesimos: 30000, debe: true }],
    });
    await pagar(bruno, ana, 30000);
    await salida.salir(bruno, actividad);
    expect(await saldos()).toEqual(['Camila→Ana: 300']);

    // RN9 de CU23: si después se une alguien, la parte de Bruno no se toca y el resto se divide entre tres
    await unir(dario);
    expect(await saldos()).toEqual(['Camila→Ana: 200', 'Darío→Ana: 200']);

    // CU24 RN11 y CU25 RN8: el gasto quedó cerrado
    const actual = await gastos.detalle(ana, actividad, gasto.id);
    expect(actual.cerrado).toBe(true);
    const datos: DatosGasto = {
      concepto: 'Nafta y peajes',
      montoCentesimos: 90000,
      pagadorId: `p:${participacion[ana]}`,
      participantes: [],
      paraTodos: true,
      comprobanteId: null,
    };
    const editar = (cambios: Partial<DatosGasto>) =>
      gastos.ejecutar(ana, actividad, randomUUID(), 'editar', { ...datos, ...cambios }, gasto.id, actual.version);
    await expect(editar({ montoCentesimos: 1 })).rejects.toMatchObject({ codigo: 'GASTO_CERRADO' });
    await expect(gastos.ejecutar(ana, actividad, randomUUID(), 'eliminar', null, gasto.id, actual.version)).rejects.toMatchObject(
      { codigo: 'GASTO_CERRADO' },
    );
    expect((await editar({})).gasto.concepto).toBe('Nafta y peajes');
    expect(await saldos()).toEqual(['Camila→Ana: 200', 'Darío→Ana: 200']);
  });

  it('CU12 RN2: quien organiza no puede salir', async () => {
    await preparar('programada');
    await expect(salida.consultar(ana, actividad)).rejects.toMatchObject({ codigo: 'ORGANIZADOR_NO_PUEDE_SALIR' });
  });

  it('CU23 RN11, CU26 RN8 y CU34 RN7: comprobante obligatorio, propio y visible para quien corresponde', async () => {
    await preparar('iniciada', [ana, bruno, camila], true);
    await expect(cargar(ana)).rejects.toMatchObject({ codigo: 'COMPROBANTE_OBLIGATORIO' });
    await expect(comprobantes.subir(ana, actividad, Buffer.from('hola'))).rejects.toMatchObject({ codigo: 'DATOS_INVALIDOS' });
    const deAna = await comprobantes.subir(ana, actividad, PNG);
    // Todavía sin usar: nadie más lo ve ni puede adjuntarlo
    await expect(comprobantes.ver(bruno, actividad, deAna.id)).rejects.toMatchObject({ estado: 404 });
    await expect(cargar(bruno, { comprobanteId: deAna.id })).rejects.toMatchObject({ codigo: 'DATOS_INVALIDOS' });
    const { gasto } = await cargar(ana, { comprobanteId: deAna.id });
    expect(gasto.comprobante).toEqual({ id: deAna.id, tipo: 'image/png' });
    expect((await comprobantes.ver(bruno, actividad, deAna.id)).contenido.equals(PNG)).toBe(true);
    // Un comprobante es de un solo gasto
    await expect(cargar(ana, { comprobanteId: deAna.id })).rejects.toMatchObject({ codigo: 'DATOS_INVALIDOS' });

    await expect(pagar(bruno, ana, 30000)).rejects.toMatchObject({ codigo: 'COMPROBANTE_OBLIGATORIO' });
    const deBruno = await comprobantes.subir(bruno, actividad, PNG);
    await pagar(bruno, ana, 30000, deBruno.id);
    await expect(comprobantes.ver(ana, actividad, deBruno.id)).resolves.toMatchObject({ tipo: 'image/png' });
    await expect(comprobantes.ver(camila, actividad, deBruno.id)).rejects.toMatchObject({ estado: 404 });
  });

  it('CU11 RN17: informa el total que le tocaría a quien se una con invitados', async () => {
    await preparar('programada');
    await cargar(ana);
    expect(await new RepartoRepositorio(db).parteSiSeUne(actividad, 1)).toBe(36000); // $ 900 entre 5, por dos personas
  });
});
