import { iniciarTareasDeEstado, proximoArchivado } from '../src/modulos/estados-actividades/estados-actividades.tareas';

describe('CU41 RN1 – horario de la tarea de archivado (23:55 en Uruguay)', () => {
  it('a la mañana, corre ese mismo día a las 23:55 de Uruguay (02:55 UTC del día siguiente)', () => {
    expect(proximoArchivado(new Date('2026-11-28T12:00:00.000Z')).toISOString()).toBe('2026-11-29T02:55:00.000Z');
  });

  it('a las 23:55 exactas o después, la próxima es al día siguiente', () => {
    expect(proximoArchivado(new Date('2026-11-29T02:55:00.000Z')).toISOString()).toBe('2026-11-30T02:55:00.000Z');
    expect(proximoArchivado(new Date('2026-11-29T02:58:00.000Z')).toISOString()).toBe('2026-11-30T02:55:00.000Z');
  });

  it('pasada la medianoche de Uruguay, corre esa misma noche', () => {
    // 00:30 del 29/11 en Uruguay
    expect(proximoArchivado(new Date('2026-11-29T03:30:00.000Z')).toISOString()).toBe('2026-11-30T02:55:00.000Z');
  });

  it('respeta el cambio de mes y de año', () => {
    expect(proximoArchivado(new Date('2026-12-31T20:00:00.000Z')).toISOString()).toBe('2027-01-01T02:55:00.000Z');
  });
});

describe('CU41 – programación de las tareas', () => {
  it('ER3 / RN5: la tarea de inicio corre al arrancar; la de archivado espera a su horario', async () => {
    const tareas = {
      iniciarActividades: jest.fn().mockResolvedValue({ actualizadas: [], fallidas: [] }),
      archivarActividades: jest.fn().mockResolvedValue({ actualizadas: [], fallidas: [] }),
    };
    const detener = iniciarTareasDeEstado(tareas, { warn: jest.fn(), error: jest.fn() });
    await new Promise((resolve) => setImmediate(resolve));
    detener();

    expect(tareas.iniciarActividades).toHaveBeenCalledTimes(1);
    expect(tareas.archivarActividades).not.toHaveBeenCalled();
  });

  it('ER3: si la ejecución entera falla, se registra y la API sigue', async () => {
    const tareas = {
      iniciarActividades: jest.fn().mockRejectedValue(new Error('base caída')),
      archivarActividades: jest.fn(),
    };
    const logger = { warn: jest.fn(), error: jest.fn() };
    const detener = iniciarTareasDeEstado(tareas, logger);
    await new Promise((resolve) => setImmediate(resolve));
    detener();

    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ evento: 'cu41_inicio_fallida' }), expect.any(String));
  });
});
