import { crearAvisoDeRemocion, textoDelAvisoDeRemocion } from '../src/modulos/actividades/aviso-de-remocion';

describe('CU31 paso 8 – aviso al participante removido', () => {
  const evento = {
    actividadId: 'a1',
    nombreActividad: 'Vóley playa en Pocitos',
    usuarioId: 'diego',
    motivo: null,
    cuposLiberados: 1,
  };

  it('texto acordado sin motivo', () => {
    expect(textoDelAvisoDeRemocion('Vóley playa en Pocitos', null)).toBe('Te removieron de Vóley playa en Pocitos.');
  });

  it('texto acordado con el motivo tal cual lo indicó el organizador', () => {
    expect(textoDelAvisoDeRemocion('Vóley playa en Pocitos', 'Se llenó con el equipo fijo')).toBe(
      'Te removieron de Vóley playa en Pocitos. Motivo: Se llenó con el equipo fijo',
    );
  });

  it('notifica solo al removido, con destino al detalle de la actividad (RN7: puede volver a unirse)', async () => {
    const notificador = { notificar: jest.fn().mockResolvedValue(undefined) };
    await crearAvisoDeRemocion({ notificador, logger: { error: jest.fn() } })({ ...evento, motivo: 'Cambio de equipo' });

    expect(notificador.notificar.mock.calls).toEqual([
      [
        'diego',
        {
          tipo: 'participanteRemovido',
          texto: 'Te removieron de Vóley playa en Pocitos. Motivo: Cambio de equipo',
          destino: { tipo: 'actividad', id: 'a1' },
        },
      ],
    ]);
  });

  it('ER2: si no se puede avisar, lo registra sin el motivo y no lanza (la remoción se conserva)', async () => {
    const notificador = { notificar: jest.fn().mockRejectedValue(new Error('Mongo caído')) };
    const logger = { error: jest.fn() };

    await expect(crearAvisoDeRemocion({ notificador, logger })({ ...evento, motivo: 'privado' })).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith(
      { evento: 'cu31_aviso_remocion_fallido', err: expect.any(Error), actividadId: 'a1', usuarioId: 'diego' },
      expect.any(String),
    );
  });
});
