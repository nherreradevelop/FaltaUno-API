import { AppError } from '../src/comun/errores';
import type { DatosGasto } from '../src/modulos/gastos/gastos.dto';
import { TEXTO_NOTIFICACION_GASTO } from '../src/modulos/gastos/gastos.notificaciones';
import {
  armarGastos,
  AHORA,
  ACTIVIDAD,
  YO,
  OTRO,
  PARTICIPACION,
  CLAVE,
  GASTO,
  GASTO_ID,
  DATOS_GASTO,
  PERSONAS,
  DEUDA,
} from './dobles-finanzas';

describe('CU23–CU25 – servicio de gastos sin dependencias externas', () => {
  it('CU23 FP: confirma gasto, reparto exacto y balance; notifica solo después del commit', async () => {
    const { servicio, tx, fuera, notificar } = armarGastos();
    const datos = { ...DATOS_GASTO, participantes: PERSONAS.map((p) => p.id), pagadorId: PERSONAS[2].id };
    const resultado = await servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', datos);
    const id = resultado.gasto.id;
    expect(tx.guardar).toHaveBeenCalledWith(
      id,
      ACTIVIDAD,
      PARTICIPACION,
      datos,
      PERSONAS[2],
      [
        { personaId: PERSONAS[2].id, participacionId: PARTICIPACION, montoCentesimos: 334 },
        { personaId: PERSONAS[0].id, participacionId: PARTICIPACION, montoCentesimos: 334 },
        { personaId: PERSONAS[1].id, participacionId: PERSONAS[1].participacionId, montoCentesimos: 333 },
      ],
      true,
    );
    expect(resultado.sinCambios).toBe(false);
    expect(tx.recalcular).toHaveBeenCalledWith(ACTIVIDAD);
    expect(tx.confirmarOperacion).toHaveBeenCalledWith(ACTIVIDAD, YO, CLAVE, expect.stringMatching(/^[a-f0-9]{64}$/), resultado);
    expect(tx.encolarNotificaciones).toHaveBeenCalledWith(
      resultado.gasto,
      [YO, OTRO],
      'gastoRegistrado',
      TEXTO_NOTIFICACION_GASTO.gastoRegistrado,
    );
    expect(notificar).toHaveBeenCalledWith({ tipo: 'gastoRegistrado', actividadId: ACTIVIDAD, gastoId: id, usuarioId: YO });
    expect(tx.auditar).toHaveBeenCalledWith(expect.objectContaining({ resultado: 'confirmada', fecha: AHORA.toISOString() }));
    expect(fuera.guardar).not.toHaveBeenCalled();
  });

  it('RNF-23: reordenar el reparto al reenviar recupera la respuesta sin duplicar el gasto ni avisos', async () => {
    const { servicio, tx, notificar } = armarGastos();
    const original = await servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS_GASTO);
    const huella = tx.confirmarOperacion.mock.calls[0][3];
    tx.operacion.mockResolvedValue({ huella, respuesta: original });
    const repetido = await servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', {
      ...DATOS_GASTO,
      participantes: [...DATOS_GASTO.participantes].reverse(),
    });
    expect(repetido).toBe(original);
    expect(tx.guardar).toHaveBeenCalledTimes(1);
    expect(tx.recalcular).toHaveBeenCalledTimes(1);
    expect(tx.encolarNotificaciones).toHaveBeenCalledTimes(1);
    expect(notificar).toHaveBeenCalledTimes(1);
    await expect(
      servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', { ...DATOS_GASTO, montoCentesimos: 2000 }),
    ).rejects.toMatchObject({ estado: 409, codigo: 'INTENTO_MODIFICADO' });
    expect(tx.guardar).toHaveBeenCalledTimes(1);
  });

  it('RNF-10: consultar un intento bloquea su clave y distingue confirmado de no registrado', async () => {
    const { servicio, tx } = armarGastos();
    expect(await servicio.consultarOperacion(YO, ACTIVIDAD, CLAVE)).toEqual({ estado: 'noRegistrada' });
    const respuesta = { gasto: GASTO, sinCambios: false };
    tx.operacion.mockResolvedValue({ huella: 'huella', respuesta });
    expect(await servicio.consultarOperacion(YO, ACTIVIDAD, CLAVE)).toEqual({ estado: 'confirmada', resultado: respuesta });
    expect(tx.bloquearOperacion).toHaveBeenCalledWith(ACTIVIDAD, YO, CLAVE);
  });

  it('CU24 FP: actualiza los datos con su versión vigente y emite el cambio confirmado', async () => {
    const { servicio, tx, notificar } = armarGastos();
    const nuevo = { ...GASTO, concepto: 'Agua y fruta', version: 3 };
    tx.detalle.mockResolvedValueOnce(GASTO).mockResolvedValueOnce(nuevo);
    const datos = { ...DATOS_GASTO, concepto: nuevo.concepto };
    expect(await servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'editar', datos, GASTO_ID, GASTO.version)).toEqual({
      gasto: nuevo,
      sinCambios: false,
    });
    expect(tx.guardar).toHaveBeenCalledWith(GASTO_ID, ACTIVIDAD, PARTICIPACION, datos, PERSONAS[0], GASTO.partes, false);
    expect(notificar).toHaveBeenCalledWith({ tipo: 'gastoEditado', actividadId: ACTIVIDAD, gastoId: GASTO_ID, usuarioId: YO });
  });

  it('CU24 A: editar sin cambios conserva versión y evita recalcular o enviar otro aviso', async () => {
    const { servicio, tx, notificar } = armarGastos();
    expect(await servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'editar', DATOS_GASTO, GASTO_ID, GASTO.version)).toEqual({
      gasto: GASTO,
      sinCambios: true,
    });
    expect(tx.guardar).not.toHaveBeenCalled();
    expect(tx.recalcular).not.toHaveBeenCalled();
    expect(tx.encolarNotificaciones).not.toHaveBeenCalled();
    expect(notificar).not.toHaveBeenCalled();
    expect(tx.confirmarOperacion).toHaveBeenCalled();
    expect(tx.auditar).toHaveBeenCalledWith(expect.objectContaining({ resultado: 'sinCambios' }));
  });

  it('CU25 FP: elimina con la versión revisada, recalcula el balance y avisa después del commit', async () => {
    const { servicio, tx, notificar } = armarGastos();
    const eliminado = { ...GASTO, eliminado: true, version: 3 };
    tx.detalle.mockResolvedValueOnce(GASTO).mockResolvedValueOnce(eliminado);
    expect((await servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'eliminar', null, GASTO_ID, GASTO.version)).gasto).toEqual(eliminado);
    expect(tx.eliminar).toHaveBeenCalledWith(GASTO_ID);
    expect(tx.guardar).not.toHaveBeenCalled();
    expect(tx.recalcular).toHaveBeenCalledWith(ACTIVIDAD);
    expect(notificar).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'gastoEliminado' }));
  });

  it.each(['editar', 'eliminar'] as const)(
    'CU24/CU25 E: %s rechaza autor ajeno, versión antigua y gasto eliminado',
    async (accion) => {
      const { servicio, tx, notificar } = armarGastos();
      tx.detalle.mockResolvedValue({ ...GASTO, registradoPorId: 'participante-ajeno' });
      await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, accion, DATOS_GASTO, GASTO_ID, 2)).rejects.toMatchObject({
        codigo: 'GASTO_SIN_PERMISO',
        estado: 403,
      });
      tx.detalle.mockResolvedValue(GASTO);
      await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, accion, DATOS_GASTO, GASTO_ID, 1)).rejects.toMatchObject({
        codigo: 'GASTO_MODIFICADO',
        estado: 409,
      });
      for (const noDisponible of [null, { ...GASTO, eliminado: true }]) {
        tx.detalle.mockResolvedValue(noDisponible);
        await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, accion, DATOS_GASTO, GASTO_ID, 2)).rejects.toMatchObject({
          codigo: 'GASTO_NO_DISPONIBLE',
          estado: 404,
        });
      }
      expect(tx.guardar).not.toHaveBeenCalled();
      expect(tx.eliminar).not.toHaveBeenCalled();
      expect(notificar).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['archivada', new Date('2026-12-01T18:00:00Z')],
    ['cancelada', new Date('2026-12-13T18:00:00Z')],
    ['iniciada', new Date(AHORA.getTime() - 14 * 86400000)],
  ])('RN: %s o plazo vencido permite consulta pero rechaza escritura (%s)', async (estado, inicio) => {
    const { servicio, tx, notificar } = armarGastos();
    tx.actividad.mockResolvedValue({ estado, inicio, participacion_id: PARTICIPACION, comprobante_obligatorio: false });
    expect(await servicio.opciones(YO, ACTIVIDAD)).toMatchObject({ puedeEscribir: false, motivo: expect.any(String) });
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS_GASTO)).rejects.toMatchObject({
      codigo: 'ACTIVIDAD_NO_ADMITE_GASTOS',
    });
    expect(tx.guardar).not.toHaveBeenCalled();
    expect(notificar).not.toHaveBeenCalled();
  });

  it('RN: el instante anterior al límite de catorce días todavía admite gastos', async () => {
    const { servicio, tx } = armarGastos();
    tx.actividad.mockResolvedValue({
      estado: 'iniciada',
      inicio: new Date(AHORA.getTime() - 14 * 86400000 + 1),
      participacion_id: PARTICIPACION,
      comprobante_obligatorio: false,
    });
    expect(await servicio.opciones(YO, ACTIVIDAD)).toMatchObject({ puedeEscribir: true, motivo: null });
  });

  it('RN: actividad inexistente o usuario ajeno no acceden a datos financieros', async () => {
    const { servicio, tx } = armarGastos();
    tx.actividad.mockResolvedValue(null);
    await expect(servicio.balances(YO, ACTIVIDAD)).rejects.toMatchObject({ estado: 404, codigo: 'ACTIVIDAD_NO_DISPONIBLE' });
    tx.actividad.mockResolvedValue({ estado: 'iniciada', inicio: AHORA, participacion_id: null, comprobante_obligatorio: false });
    await expect(servicio.listar(YO, ACTIVIDAD)).rejects.toMatchObject({ estado: 403, codigo: 'GASTOS_SIN_PERMISO' });
    expect(tx.balances).not.toHaveBeenCalled();
    expect(tx.listar).not.toHaveBeenCalled();
    expect(tx.personas).not.toHaveBeenCalled();
  });

  it('CU34: pagina, consulta detalle y balances solo tras autorizar la participación', async () => {
    const { servicio, tx } = armarGastos();
    const cursor = { fecha: AHORA.toISOString(), id: GASTO_ID };
    const pagina = await servicio.listar(YO, ACTIVIDAD, Buffer.from(JSON.stringify(cursor)).toString('base64url'));
    expect(tx.listar).toHaveBeenCalledWith(ACTIVIDAD, cursor);
    expect(pagina).toMatchObject({ gastos: [GASTO], opciones: { personas: PERSONAS, participacionActualId: PARTICIPACION } });
    await servicio.listar(YO, ACTIVIDAD);
    expect(tx.listar).toHaveBeenLastCalledWith(ACTIVIDAD, undefined);
    expect(await servicio.detalle(YO, ACTIVIDAD, GASTO_ID)).toEqual(GASTO);
    expect(await servicio.balances(YO, ACTIVIDAD)).toEqual([DEUDA]);
    expect(tx.actividad).toHaveBeenCalledWith(ACTIVIDAD, YO, false);
    for (const ausente of [null, { ...GASTO, eliminado: true }]) {
      tx.detalle.mockResolvedValue(ausente);
      await expect(servicio.detalle(YO, ACTIVIDAD, GASTO_ID)).rejects.toMatchObject({ codigo: 'GASTO_NO_DISPONIBLE' });
    }
  });

  it.each(['no-es-json', Buffer.from('{"fecha":"incorrecta","id":"invalido"}').toString('base64url')])(
    'ER: rechaza cursor corrupto sin consultar la página (%s)',
    async (cursor) => {
      const { servicio, tx } = armarGastos();
      await expect(servicio.listar(YO, ACTIVIDAD, cursor)).rejects.toMatchObject({
        estado: 400,
        campos: { cursor: expect.any(String) },
      });
      expect(tx.listar).not.toHaveBeenCalled();
    },
  );

  it('CU23 E: valida pagador y participantes contra las personas actuales de la actividad', async () => {
    const { servicio, tx, notificar } = armarGastos();
    const casos: { datos: DatosGasto; campo: string }[] = [
      { datos: { ...DATOS_GASTO, pagadorId: 'ajeno' }, campo: 'pagadorId' },
      { datos: { ...DATOS_GASTO, participantes: ['ajeno'] }, campo: 'participantes' },
    ];
    for (const { datos, campo } of casos) {
      await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', datos)).rejects.toMatchObject({
        estado: 400,
        campos: { [campo]: expect.any(String) },
      });
    }
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', null)).rejects.toMatchObject({
      estado: 400,
      campos: { cuerpo: expect.any(String) },
    });
    expect(tx.guardar).not.toHaveBeenCalled();
    expect(notificar).not.toHaveBeenCalled();
  });

  it.each(['guardar', 'recalcular', 'confirmarOperacion', 'encolarNotificaciones', 'auditar'] as const)(
    'ER: si falla %s propaga el error y no emite eventos de una transacción fallida',
    async (metodo) => {
      const { servicio, tx, fuera, notificar } = armarGastos();
      const fallo = new Error(`Fallo ${metodo}`);
      tx[metodo].mockRejectedValue(fallo);
      await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS_GASTO)).rejects.toBe(fallo);
      expect(notificar).not.toHaveBeenCalled();
      expect(fuera.auditar).toHaveBeenCalledWith(expect.objectContaining({ resultado: 'fallida', codigo: 'ERROR_INTERNO' }));
    },
  );

  it('ER: si falla el commit o no se recupera el gasto no se avisa éxito; la auditoría secundaria conserva el error original', async () => {
    const { servicio, tx, fuera, control, notificar, alFallarAuditoria } = armarGastos();
    const fallo = new Error('COMMIT');
    control.falloCommit = fallo;
    const falloAuditoria = new Error('Auditoría');
    fuera.auditar.mockRejectedValue(falloAuditoria);
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS_GASTO)).rejects.toBe(fallo);
    expect(notificar).not.toHaveBeenCalled();
    expect(alFallarAuditoria).toHaveBeenCalledWith(falloAuditoria, expect.objectContaining({ resultado: 'fallida' }));
    control.falloCommit = null;
    tx.detalle.mockResolvedValue(null);
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS_GASTO)).rejects.toThrow('No se recuperó el gasto');
    expect(tx.confirmarOperacion).toHaveBeenCalledTimes(1);
  });

  it('ER: audita un rechazo de negocio sin incluir el concepto ni el monto del gasto', async () => {
    const { servicio, tx, fuera } = armarGastos();
    tx.guardar.mockRejectedValue(new AppError(409, 'BALANCE_FUERA_DE_RANGO', 'Balance fuera de rango.'));
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS_GASTO)).rejects.toMatchObject({
      codigo: 'BALANCE_FUERA_DE_RANGO',
    });
    expect(fuera.auditar).toHaveBeenCalledWith({
      actividadId: ACTIVIDAD,
      usuarioId: YO,
      gastoId: null,
      accion: 'registrar',
      fecha: AHORA.toISOString(),
      resultado: 'rechazada',
      codigo: 'BALANCE_FUERA_DE_RANGO',
    });
  });

  it('CU23 RN2 y RN8: programada admite gastos y con paraTodos reparte entre quienes participan ahora', async () => {
    const { servicio, tx } = armarGastos();
    tx.actividad.mockResolvedValue({
      estado: 'programada',
      inicio: new Date('2026-12-20T18:00:00Z'),
      participacion_id: PARTICIPACION,
      comprobante_obligatorio: false,
    });
    await servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', { ...DATOS_GASTO, paraTodos: true, participantes: [] });
    const partes = tx.guardar.mock.calls[0][5];
    expect(partes.map((parte) => parte.personaId).sort()).toEqual(PERSONAS.map((persona) => persona.id).sort());
  });

  it('CU23 RN11: sin comprobante, lo rechaza si el organizador lo exige', async () => {
    const { servicio, tx } = armarGastos();
    tx.actividad.mockResolvedValue({
      estado: 'iniciada',
      inicio: AHORA,
      participacion_id: PARTICIPACION,
      comprobante_obligatorio: true,
    });
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS_GASTO)).rejects.toMatchObject({
      codigo: 'COMPROBANTE_OBLIGATORIO',
    });
    expect(tx.guardar).not.toHaveBeenCalled();
  });

  it('CU24 E5 y CU25 E3: con alguien que ya salió solo cambian el concepto y el comprobante', async () => {
    const { servicio, tx } = armarGastos();
    tx.detalle.mockResolvedValue({ ...GASTO, cerrado: true });
    const editar = (cambios: Partial<typeof DATOS_GASTO>) =>
      servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'editar', { ...DATOS_GASTO, ...cambios }, GASTO_ID, GASTO.version);
    await expect(editar({ montoCentesimos: 5 })).rejects.toMatchObject({ codigo: 'GASTO_CERRADO' });
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'eliminar', null, GASTO_ID, GASTO.version)).rejects.toMatchObject({
      codigo: 'GASTO_CERRADO',
    });
    await editar({ concepto: 'Agua fría' });
    expect(tx.guardarSinMontos).toHaveBeenCalledWith(GASTO_ID, 'Agua fría', null);
    expect(tx.guardar).not.toHaveBeenCalled();
  });
});
