import { PronosticoServicio, fechaYFranjaLocal, celdaDeGrilla } from '../src/modulos/pronostico/pronostico.servicio';

const URL_WEBHOOK = 'https://n8n.example.test/webhook/pronostico';

function crearDependencias() {
  const db = { query: jest.fn().mockResolvedValue({ rows: [] }) as jest.Mock };
  const fetch = jest.fn().mockResolvedValue(
    new Response(JSON.stringify([{ accion: 'creado', resumen: 'Viento del S.', datos_ambientales: { clima: {} } }]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  ) as jest.Mock;
  const logger = { error: jest.fn() };
  return { db, fetch, logger };
}

const ACTIVIDAD = {
  deporteId: 1,
  deporteNombre: 'Surf',
  lat: -34.6625,
  lng: -54.1571,
  fechaHoraInicio: '2026-12-10T08:00:00-03:00',
};

describe('PronosticoServicio', () => {
  it('devuelve el pronóstico guardado sin llamar a n8n', async () => {
    const dependencias = crearDependencias();
    dependencias.db.query.mockResolvedValueOnce({ rows: [{ resumen: 'Ya existía.', datos_ambientales: { a: 1 } }] });
    const servicio = new PronosticoServicio({ ...dependencias, urlWebhook: URL_WEBHOOK, timeoutMs: 1000 });

    expect(await servicio.obtenerOCrear(ACTIVIDAD)).toEqual({
      origen: 'base',
      resumen: 'Ya existía.',
      datosAmbientales: { a: 1 },
    });
    expect(dependencias.fetch).not.toHaveBeenCalled();
    expect(dependencias.db.query.mock.calls[0][1]).toEqual(['open-meteo-best_match', -34.75, -54.25, '2026-12-10', 'manana', 1]);
  });

  it('enlaza la actividad con el informe que ya existía', async () => {
    const dependencias = crearDependencias();
    dependencias.db.query
      .mockResolvedValueOnce({ rows: [{ id: 'informe-1', resumen: 'Ya existía.', datos_ambientales: {} }] })
      .mockResolvedValueOnce({ rows: [] });
    const servicio = new PronosticoServicio({ ...dependencias, urlWebhook: URL_WEBHOOK, timeoutMs: 1000 });

    await servicio.obtenerOCrear({ ...ACTIVIDAD, actividadId: 'actividad-1' });
    const [sql, valores] = dependencias.db.query.mock.calls[1];
    expect(sql).toContain('UPDATE actividad SET informe_pronostico_id');
    expect(valores).toEqual(['informe-1', 'actividad-1']);
  });

  it('enlaza la actividad con la fila que devuelve n8n', async () => {
    const dependencias = crearDependencias();
    dependencias.db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
    dependencias.fetch.mockResolvedValueOnce(
      new Response(JSON.stringify([{ id: 'informe-2', accion: 'creado', resumen: 'Nuevo.' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const servicio = new PronosticoServicio({ ...dependencias, urlWebhook: URL_WEBHOOK, timeoutMs: 1000 });

    await servicio.obtenerOCrear({ ...ACTIVIDAD, actividadId: 'actividad-1' });
    expect(dependencias.db.query.mock.calls[1][1]).toEqual(['informe-2', 'actividad-1']);
  });

  it('si no existe, llama al webhook con action create y devuelve lo que responde n8n', async () => {
    const dependencias = crearDependencias();
    const servicio = new PronosticoServicio({ ...dependencias, urlWebhook: URL_WEBHOOK, timeoutMs: 1000 });

    expect(await servicio.obtenerOCrear(ACTIVIDAD)).toEqual({
      origen: 'n8n',
      resumen: 'Viento del S.',
      datosAmbientales: { clima: {} },
    });
    const [url, init] = dependencias.fetch.mock.calls[0];
    expect(url).toBe(URL_WEBHOOK);
    expect(JSON.parse(init.body)).toEqual({
      action: 'create',
      deporte: 'Surf',
      latitud: -34.6625,
      longitud: -54.1571,
      fechaHoraInicio: '2026-12-10T08:00:00-03:00',
    });
  });

  it('si n8n falla, devuelve null y no lanza: la actividad ya está creada', async () => {
    const dependencias = crearDependencias();
    dependencias.fetch.mockResolvedValueOnce(new Response('error', { status: 500 }));
    const servicio = new PronosticoServicio({ ...dependencias, urlWebhook: URL_WEBHOOK, timeoutMs: 1000 });

    expect(await servicio.obtenerOCrear(ACTIVIDAD)).toBeNull();
    expect(dependencias.logger.error).toHaveBeenCalled();
  });

  it('sin URL configurada está desactivado: no consulta la base ni llama a n8n', async () => {
    const dependencias = crearDependencias();
    const servicio = new PronosticoServicio({ ...dependencias, urlWebhook: '', timeoutMs: 1000 });

    expect(await servicio.obtenerOCrear(ACTIVIDAD)).toBeNull();
    expect(dependencias.db.query).not.toHaveBeenCalled();
    expect(dependencias.fetch).not.toHaveBeenCalled();
  });
});

describe('PronosticoServicio.enlazarDesdeBase (detalle sin enlace)', () => {
  it('si el informe está en la base, lo enlaza y no llama a n8n', async () => {
    const dependencias = crearDependencias();
    dependencias.db.query
      .mockResolvedValueOnce({ rows: [{ id: 'informe-1', resumen: 'Guardado.', datos_ambientales: {} }] })
      .mockResolvedValueOnce({ rows: [] });
    const servicio = new PronosticoServicio({ ...dependencias, urlWebhook: URL_WEBHOOK, timeoutMs: 1000 });

    expect(await servicio.enlazarDesdeBase({ ...ACTIVIDAD, actividadId: 'actividad-1' })).toBe(true);
    const [sql, valores] = dependencias.db.query.mock.calls[1];
    expect(sql).toContain('UPDATE actividad SET informe_pronostico_id');
    expect(valores).toEqual(['informe-1', 'actividad-1']);
    expect(dependencias.fetch).not.toHaveBeenCalled();
  });

  it('si el informe no está en la base, no enlaza nada', async () => {
    const dependencias = crearDependencias();
    const servicio = new PronosticoServicio({ ...dependencias, urlWebhook: URL_WEBHOOK, timeoutMs: 1000 });

    expect(await servicio.enlazarDesdeBase({ ...ACTIVIDAD, actividadId: 'actividad-1' })).toBe(false);
    expect(dependencias.db.query).toHaveBeenCalledTimes(1);
    expect(dependencias.fetch).not.toHaveBeenCalled();
  });

  it('busca el informe aunque el webhook esté desactivado: el informe pudo crearse antes', async () => {
    const dependencias = crearDependencias();
    dependencias.db.query
      .mockResolvedValueOnce({ rows: [{ id: 'informe-1', resumen: 'Guardado.', datos_ambientales: {} }] })
      .mockResolvedValueOnce({ rows: [] });
    const servicio = new PronosticoServicio({ ...dependencias, urlWebhook: '', timeoutMs: 1000 });

    expect(await servicio.enlazarDesdeBase({ ...ACTIVIDAD, actividadId: 'actividad-1' })).toBe(true);
  });

  it('si la base falla, devuelve false y no lanza: el detalle se muestra igual', async () => {
    const dependencias = crearDependencias();
    dependencias.db.query.mockRejectedValueOnce(new Error('conexión caída'));
    const servicio = new PronosticoServicio({ ...dependencias, urlWebhook: URL_WEBHOOK, timeoutMs: 1000 });

    expect(await servicio.enlazarDesdeBase({ ...ACTIVIDAD, actividadId: 'actividad-1' })).toBe(false);
    expect(dependencias.logger.error).toHaveBeenCalled();
  });

  it('si falla el UPDATE del enlace, devuelve false', async () => {
    const dependencias = crearDependencias();
    dependencias.db.query
      .mockResolvedValueOnce({ rows: [{ id: 'informe-1', resumen: 'Guardado.', datos_ambientales: {} }] })
      .mockRejectedValueOnce(new Error('conexión caída'));
    const servicio = new PronosticoServicio({ ...dependencias, urlWebhook: URL_WEBHOOK, timeoutMs: 1000 });

    expect(await servicio.enlazarDesdeBase({ ...ACTIVIDAD, actividadId: 'actividad-1' })).toBe(false);
  });
});

describe('fechaYFranjaLocal', () => {
  it('usa la hora de Montevideo para la franja', () => {
    expect(fechaYFranjaLocal('2026-12-10T08:00:00-03:00')).toEqual({ fecha: '2026-12-10', franja: 'manana' });
    expect(fechaYFranjaLocal('2026-12-10T15:30:00-03:00')).toEqual({ fecha: '2026-12-10', franja: 'tarde' });
    expect(fechaYFranjaLocal('2026-12-10T21:00:00-03:00')).toEqual({ fecha: '2026-12-10', franja: 'noche' });
  });

  it('convierte UTC a la fecha local correcta', () => {
    // 02:00 UTC del 10 = 23:00 del 9 en Montevideo
    expect(fechaYFranjaLocal('2026-12-10T02:00:00Z')).toEqual({ fecha: '2026-12-09', franja: 'noche' });
  });
});

describe('celdaDeGrilla', () => {
  it('redondea a la grilla de 0.25°', () => {
    expect(celdaDeGrilla(-34.6625)).toBe(-34.75);
    expect(celdaDeGrilla(-54.1571)).toBe(-54.25);
  });
});
