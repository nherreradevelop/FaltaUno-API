import { AppError } from '../src/comun/errores';
import {
  armarPagos,
  AHORA,
  ACTIVIDAD,
  YO,
  OTRO,
  PARTICIPACION,
  PARTICIPACION_OTRO,
  CLAVE,
  PAGO,
  PAGO_ID,
  PERSONAS,
  DEUDA,
} from './dobles-finanzas';

const DATOS = { pagadorId: PARTICIPACION, receptorId: PARTICIPACION_OTRO, montoCentesimos: 400 };

describe('CU26 + CU24/CU25 – servicio de pagos sin dependencias externas', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: AHORA });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([400, 1000])(
    'CU26 FP/RN3: registra un pago parcial o total de %i centésimos y avisa después del commit',
    async (montoCentesimos) => {
      const { servicio, tx, fuera, notificar } = armarPagos();
      tx.detalle.mockImplementation(async (_actividad, id) => ({ ...PAGO, id, montoCentesimos }));
      const resultado = await servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', { ...DATOS, montoCentesimos });
      expect(resultado.sinCambios).toBe(false);
      expect(tx.guardar).toHaveBeenCalledWith(
        resultado.pago.id,
        ACTIVIDAD,
        PARTICIPACION,
        PARTICIPACION,
        PARTICIPACION_OTRO,
        montoCentesimos,
        null,
        true,
      );
      expect(tx.calcular).toHaveBeenCalledWith(ACTIVIDAD, undefined);
      expect(tx.recalcular).toHaveBeenCalledWith(ACTIVIDAD);
      expect(tx.confirmar).toHaveBeenCalledWith(ACTIVIDAD, YO, CLAVE, expect.stringMatching(/^[a-f0-9]{64}$/), resultado);
      expect(notificar).toHaveBeenCalledWith({
        tipo: 'pagoRegistrado',
        actividadId: ACTIVIDAD,
        pagoId: resultado.pago.id,
        usuarioId: YO,
      });
      expect(tx.gastos.auditar).toHaveBeenCalledWith({
        tipo: 'pago',
        accion: 'registrar',
        actividadId: ACTIVIDAD,
        pagoId: resultado.pago.id,
        usuarioId: YO,
        fecha: AHORA.toISOString(),
        resultado: 'confirmada',
      });
      expect(fuera.guardar).not.toHaveBeenCalled();
    },
  );

  it('CU26 RN1: el receptor también puede registrar el pago de su deuda a cobrar', async () => {
    const { servicio, tx } = armarPagos();
    tx.gastos.actividad.mockResolvedValue({
      estado: 'iniciada',
      inicio: AHORA,
      participacion_id: PARTICIPACION_OTRO,
      comprobante_obligatorio: false,
    });
    await servicio.ejecutar(OTRO, ACTIVIDAD, CLAVE, 'registrar', DATOS);
    expect(tx.guardar).toHaveBeenCalledWith(
      expect.any(String),
      ACTIVIDAD,
      PARTICIPACION_OTRO,
      PARTICIPACION,
      PARTICIPACION_OTRO,
      400,
      null,
      true,
    );
  });

  it('RNF-23: recuperar o reenviar el intento confirmado conserva la respuesta y rechaza cambios de monto', async () => {
    const { servicio, tx, notificar } = armarPagos();
    expect(await servicio.consultarOperacion(YO, ACTIVIDAD, CLAVE)).toEqual({ estado: 'noRegistrada' });
    const primera = await servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS);
    tx.operacion.mockResolvedValue({ huella: tx.confirmar.mock.calls[0][3], respuesta: primera });
    expect(await servicio.consultarOperacion(YO, ACTIVIDAD, CLAVE)).toEqual({ estado: 'confirmada', resultado: primera });
    expect(await servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS)).toBe(primera);
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', { ...DATOS, montoCentesimos: 500 })).rejects.toMatchObject({
      estado: 409,
      codigo: 'INTENTO_MODIFICADO',
    });
    expect(tx.guardar).toHaveBeenCalledTimes(1);
    expect(tx.recalcular).toHaveBeenCalledTimes(1);
    expect(notificar).toHaveBeenCalledTimes(1);
  });

  it('CU24 FP/RN9: editar excluye el efecto anterior y conserva participantes aunque el cuerpo intente cambiarlos', async () => {
    const { servicio, tx, notificar } = armarPagos();
    const actualizado = { ...PAGO, montoCentesimos: 700, version: 3 };
    tx.detalle.mockResolvedValueOnce(PAGO).mockResolvedValueOnce(actualizado);
    const resultado = await servicio.ejecutar(
      YO,
      ACTIVIDAD,
      CLAVE,
      'editar',
      {
        montoCentesimos: 700,
        pagadorId: 'ajeno',
        receptorId: 'otro-ajeno',
      },
      PAGO_ID,
      PAGO.version,
    );
    expect(resultado).toEqual({ pago: actualizado, sinCambios: false });
    expect(tx.calcular).toHaveBeenCalledWith(ACTIVIDAD, PAGO_ID);
    expect(tx.guardar).toHaveBeenCalledWith(
      PAGO_ID,
      ACTIVIDAD,
      PARTICIPACION,
      PARTICIPACION,
      PARTICIPACION_OTRO,
      700,
      null,
      false,
    );
    expect(notificar).toHaveBeenCalledWith({ tipo: 'pagoEditado', actividadId: ACTIVIDAD, pagoId: PAGO_ID, usuarioId: YO });
  });

  it('CU24 A: el mismo monto conserva versión, confirma la intención y evita otro efecto financiero o evento', async () => {
    const { servicio, tx, notificar } = armarPagos();
    expect(
      await servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'editar', { montoCentesimos: PAGO.montoCentesimos }, PAGO_ID, PAGO.version),
    ).toEqual({ pago: PAGO, sinCambios: true });
    expect(tx.guardar).not.toHaveBeenCalled();
    expect(tx.recalcular).not.toHaveBeenCalled();
    expect(notificar).not.toHaveBeenCalled();
    expect(tx.confirmar).toHaveBeenCalled();
    expect(tx.gastos.auditar).toHaveBeenCalledWith(expect.objectContaining({ resultado: 'sinCambios' }));
  });

  it('CU25 FP: la baja confirmada retira el pago y recalcula sin volver a validar el monto', async () => {
    const { servicio, tx, notificar } = armarPagos();
    const eliminado = { ...PAGO, eliminado: true, version: 3 };
    tx.detalle.mockResolvedValueOnce(PAGO).mockResolvedValueOnce(eliminado);
    expect((await servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'eliminar', null, PAGO_ID, PAGO.version)).pago).toEqual(eliminado);
    expect(tx.eliminar).toHaveBeenCalledWith(PAGO_ID);
    expect(tx.recalcular).toHaveBeenCalledWith(ACTIVIDAD);
    expect(tx.calcular).not.toHaveBeenCalled();
    expect(tx.guardar).not.toHaveBeenCalled();
    expect(notificar).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'pagoEliminado' }));
  });

  it.each(['editar', 'eliminar'] as const)(
    'CU24/CU25 E: %s exige autor y versión vigente, aun si el usuario es una de las partes',
    async (accion) => {
      const { servicio, tx, notificar } = armarPagos();
      tx.detalle.mockResolvedValue({ ...PAGO, registradoPorId: PARTICIPACION_OTRO });
      await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, accion, DATOS, PAGO_ID, 2)).rejects.toMatchObject({
        codigo: 'PAGO_SIN_PERMISO',
        estado: 403,
      });
      tx.detalle.mockResolvedValue(PAGO);
      await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, accion, DATOS, PAGO_ID, 1)).rejects.toMatchObject({
        codigo: 'PAGO_MODIFICADO',
        estado: 409,
      });
      expect(tx.guardar).not.toHaveBeenCalled();
      expect(tx.eliminar).not.toHaveBeenCalled();
      expect(notificar).not.toHaveBeenCalled();
    },
  );

  it.each([null, { ...PAGO, eliminado: true }, { ...PAGO, pagadorId: 'ajeno', receptorId: 'otro-ajeno' }])(
    'RN4: pago inexistente, eliminado o ajeno responde sin revelar sus datos (%p)',
    async (pago) => {
      const { servicio, tx } = armarPagos();
      tx.detalle.mockResolvedValue(pago);
      await expect(servicio.detalle(YO, ACTIVIDAD, PAGO_ID)).rejects.toMatchObject({ codigo: 'PAGO_NO_DISPONIBLE', estado: 404 });
      await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'eliminar', null, PAGO_ID, 2)).rejects.toMatchObject({
        codigo: 'PAGO_NO_DISPONIBLE',
      });
      expect(tx.calcular).not.toHaveBeenCalled();
      expect(tx.eliminar).not.toHaveBeenCalled();
    },
  );

  it('RN4: ambas partes consultan el detalle con el máximo calculado excluyendo el pago actual', async () => {
    const { servicio, tx } = armarPagos();
    expect(await servicio.detalle(YO, ACTIVIDAD, PAGO_ID)).toEqual({ ...PAGO, maximoCentesimos: 1000 });
    tx.gastos.actividad.mockResolvedValue({
      estado: 'iniciada',
      inicio: AHORA,
      participacion_id: PARTICIPACION_OTRO,
      comprobante_obligatorio: false,
    });
    tx.calcular.mockResolvedValue([]);
    expect(await servicio.detalle(OTRO, ACTIVIDAD, PAGO_ID)).toEqual({ ...PAGO, maximoCentesimos: 0 });
    expect(tx.calcular).toHaveBeenCalledWith(ACTIVIDAD, PAGO_ID);
  });

  it('RN4: filtra deudas propias y pagina el historial usando la participación de la sesión', async () => {
    const { servicio, tx } = armarPagos();
    const aCobrar = { deudorId: PARTICIPACION_OTRO, acreedorId: PARTICIPACION, montoCentesimos: 200 };
    tx.gastos.balances.mockResolvedValue([DEUDA, aCobrar, { deudorId: 'ajeno', acreedorId: 'otro-ajeno', montoCentesimos: 900 }]);
    expect(await servicio.opciones(YO, ACTIVIDAD)).toEqual({
      personas: PERSONAS,
      personasQueSalieron: [],
      comprobanteObligatorio: false,
      participacionActualId: PARTICIPACION,
      puedeEscribir: true,
      motivo: null,
      deudas: [DEUDA, aCobrar],
      historialVencido: false,
      historialHasta: null,
    });
    const cursor = { fecha: AHORA.toISOString(), id: PAGO_ID };
    expect(await servicio.listar(YO, ACTIVIDAD, Buffer.from(JSON.stringify(cursor)).toString('base64url'))).toMatchObject({
      pagos: [PAGO],
      opciones: { deudas: [DEUDA, aCobrar] },
    });
    expect(tx.listar).toHaveBeenCalledWith(ACTIVIDAD, PARTICIPACION, cursor);
    await servicio.listar(YO, ACTIVIDAD);
    expect(tx.listar).toHaveBeenLastCalledWith(ACTIVIDAD, PARTICIPACION, undefined);
  });

  it('RNF-16: oculta historial vencido, conserva balances y bloquea detalle, consultas de intención y escrituras', async () => {
    const { servicio, tx, notificar } = armarPagos();
    tx.retencion.mockResolvedValue({ vencido: true, hasta: AHORA });
    tx.gastos.actividad.mockResolvedValue({
      estado: 'archivada',
      inicio: AHORA,
      participacion_id: PARTICIPACION,
      comprobante_obligatorio: false,
    });
    expect(await servicio.listar(YO, ACTIVIDAD)).toMatchObject({
      pagos: [],
      siguienteCursor: null,
      opciones: { deudas: [DEUDA], historialVencido: true, historialHasta: AHORA.toISOString(), puedeEscribir: false },
    });
    await expect(servicio.detalle(YO, ACTIVIDAD, PAGO_ID)).rejects.toMatchObject({
      codigo: 'HISTORIAL_PAGOS_VENCIDO',
      estado: 410,
    });
    await expect(servicio.consultarOperacion(YO, ACTIVIDAD, CLAVE)).rejects.toMatchObject({ codigo: 'HISTORIAL_PAGOS_VENCIDO' });
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS)).rejects.toMatchObject({
      codigo: 'HISTORIAL_PAGOS_VENCIDO',
    });
    expect(tx.listar).not.toHaveBeenCalled();
    expect(tx.detalle).not.toHaveBeenCalled();
    expect(tx.guardar).not.toHaveBeenCalled();
    expect(notificar).not.toHaveBeenCalled();
  });

  it.each(['archivada', 'iniciada-vencida'])(
    'CU26 E3/RN6: %s mantiene consulta en modo lectura y rechaza pagos',
    async (estado) => {
      const { servicio, tx } = armarPagos();
      const vencida = estado === 'iniciada-vencida';
      tx.gastos.actividad.mockResolvedValue({
        estado: vencida ? 'iniciada' : estado,
        inicio: vencida ? new Date(AHORA.getTime() - 14 * 86400000) : AHORA,
        participacion_id: PARTICIPACION,
        comprobante_obligatorio: false,
      });
      expect(await servicio.opciones(YO, ACTIVIDAD)).toMatchObject({ puedeEscribir: false, motivo: expect.any(String) });
      await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS)).rejects.toMatchObject({
        codigo: 'ACTIVIDAD_NO_ADMITE_PAGOS',
        estado: 409,
      });
      expect(tx.guardar).not.toHaveBeenCalled();
    },
  );

  it('RN6: un milisegundo antes del límite admite el registro', async () => {
    const { servicio, tx } = armarPagos();
    tx.gastos.actividad.mockResolvedValue({
      estado: 'iniciada',
      inicio: new Date(AHORA.getTime() - 14 * 86400000 + 1),
      participacion_id: PARTICIPACION,
      comprobante_obligatorio: false,
    });
    expect(await servicio.opciones(YO, ACTIVIDAD)).toMatchObject({ puedeEscribir: true });
  });

  it('RN1: rechaza actividad inexistente y usuarios que no participan antes de consultar el historial', async () => {
    const { servicio, tx } = armarPagos();
    tx.gastos.actividad.mockResolvedValue(null);
    await expect(servicio.opciones(YO, ACTIVIDAD)).rejects.toMatchObject({ codigo: 'ACTIVIDAD_NO_DISPONIBLE', estado: 404 });
    tx.gastos.actividad.mockResolvedValue({
      estado: 'iniciada',
      inicio: AHORA,
      participacion_id: null,
      comprobante_obligatorio: false,
    });
    await expect(servicio.listar(YO, ACTIVIDAD)).rejects.toMatchObject({ codigo: 'PAGOS_SIN_PERMISO', estado: 403 });
    expect(tx.listar).not.toHaveBeenCalled();
    expect(tx.retencion).not.toHaveBeenCalled();
  });

  it.each([
    null,
    {},
    { ...DATOS, pagadorId: PARTICIPACION_OTRO },
    { pagadorId: 'ajeno', receptorId: 'otro-ajeno', montoCentesimos: 100 },
  ])('RN1: exige dos partes distintas y que el autor sea una de ellas (%p)', async (datos) => {
    const { servicio, tx } = armarPagos();
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', datos)).rejects.toMatchObject({
      codigo: 'PAGO_SIN_PERMISO',
      estado: 403,
    });
    expect(tx.guardar).not.toHaveBeenCalled();
    expect(tx.calcular).not.toHaveBeenCalled();
  });

  it.each(
    [[], [PERSONAS[0]], [PERSONAS[2], PERSONAS[1]], [{ ...PERSONAS[0], usuarioId: null }, PERSONAS[1]]].map((personas) => ({
      personas,
    })),
  )(
    'RN1/RN7: las partes deben ser participantes registrados actuales, sin sustituirlos por invitados (%p)',
    async ({ personas }) => {
      const { servicio, tx } = armarPagos();
      tx.gastos.personas.mockResolvedValue(personas);
      await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS)).rejects.toMatchObject({
        estado: 400,
        campos: { participantes: expect.any(String) },
      });
      expect(tx.calcular).not.toHaveBeenCalled();
      expect(tx.guardar).not.toHaveBeenCalled();
    },
  );

  it.each([0, -1, 1001, 1.5, '400', undefined, null])(
    'CU26 E1: monto inválido %p informa el máximo vigente sin guardar',
    async (montoCentesimos) => {
      const { servicio, tx, notificar } = armarPagos();
      await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', { ...DATOS, montoCentesimos })).rejects.toMatchObject({
        estado: 400,
        codigo: 'MONTO_PAGO_INVALIDO',
        campos: { montoCentesimos: expect.stringContaining('10.00') },
      });
      expect(tx.guardar).not.toHaveBeenCalled();
      expect(tx.recalcular).not.toHaveBeenCalled();
      expect(notificar).not.toHaveBeenCalled();
    },
  );

  it('CU26 E2: si la deuda ya fue saldada, rechaza el pago sin otra actualización del balance', async () => {
    const { servicio, tx } = armarPagos();
    tx.calcular.mockResolvedValue([]);
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS)).rejects.toMatchObject({
      codigo: 'SIN_DEUDA_PENDIENTE',
      estado: 409,
    });
    expect(tx.guardar).not.toHaveBeenCalled();
    expect(tx.recalcular).not.toHaveBeenCalled();
  });

  it.each(['no-es-json', Buffer.from('{"id":"ajeno","fecha":"sin-fecha"}').toString('base64url')])(
    'ER: cursor inválido no consulta la página (%s)',
    async (cursor) => {
      const { servicio, tx } = armarPagos();
      await expect(servicio.listar(YO, ACTIVIDAD, cursor)).rejects.toMatchObject({
        estado: 400,
        campos: { cursor: expect.any(String) },
      });
      expect(tx.listar).not.toHaveBeenCalled();
    },
  );

  it.each(['guardar', 'recalcular', 'confirmar'] as const)(
    'CU26 ER1: un fallo al %s se propaga y nunca emite éxito antes del commit',
    async (metodo) => {
      const { servicio, tx, fuera, notificar } = armarPagos();
      const fallo = new Error(`Fallo ${metodo}`);
      tx[metodo].mockRejectedValue(fallo);
      await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS)).rejects.toBe(fallo);
      expect(notificar).not.toHaveBeenCalled();
      expect(fuera.gastos.auditar).toHaveBeenCalledWith(
        expect.objectContaining({ resultado: 'fallida', codigo: 'ERROR_INTERNO' }),
      );
    },
  );

  it('CU26 ER1: fallos de auditoría o commit y pago no recuperado conservan el error original sin eventos', async () => {
    const { servicio, tx, fuera, control, notificar, alFallarAuditoria } = armarPagos();
    const fallo = new Error('COMMIT');
    const falloSecundario = new Error('Auditoría caída');
    control.falloCommit = fallo;
    fuera.gastos.auditar.mockRejectedValue(falloSecundario);
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS)).rejects.toBe(fallo);
    expect(alFallarAuditoria).toHaveBeenCalledWith(falloSecundario);
    control.falloCommit = null;
    tx.detalle.mockResolvedValue(null);
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS)).rejects.toThrow('No se recuperó el pago');
    tx.detalle.mockResolvedValue(PAGO);
    tx.gastos.auditar.mockRejectedValue(falloSecundario);
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS)).rejects.toBe(falloSecundario);
    expect(notificar).not.toHaveBeenCalled();
  });

  it('RNF-09: un rechazo financiero se audita sin importes ni copias del historial', async () => {
    const { servicio, tx, fuera } = armarPagos();
    tx.guardar.mockRejectedValue(new AppError(409, 'BALANCE_FUERA_DE_RANGO', 'Fuera de rango.'));
    await expect(servicio.ejecutar(YO, ACTIVIDAD, CLAVE, 'registrar', DATOS)).rejects.toMatchObject({
      codigo: 'BALANCE_FUERA_DE_RANGO',
    });
    expect(fuera.gastos.auditar).toHaveBeenCalledWith({
      tipo: 'pago',
      accion: 'registrar',
      actividadId: ACTIVIDAD,
      pagoId: null,
      usuarioId: YO,
      fecha: AHORA.toISOString(),
      resultado: 'rechazada',
      codigo: 'BALANCE_FUERA_DE_RANGO',
    });
  });
});
