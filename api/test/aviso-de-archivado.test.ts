import { crearAvisoDeArchivado, textoDelAvisoDeArchivado } from '../src/modulos/estados-actividades/aviso-de-archivado';

describe('CU41 paso 7 – aviso de archivado', () => {
  const evento = { actividadId: 'a1', nombre: 'Vóley en Playa Ramírez', participantes: ['elian', 'diego'] };

  it('texto acordado, sin datos sensibles (CU40 RN7)', () => {
    expect(textoDelAvisoDeArchivado('Vóley en Playa Ramírez')).toBe(
      '"Vóley en Playa Ramírez" fue archivada. Ya podés valorar a los demás participantes.',
    );
  });

  it('notifica a cada participante, organizador incluido, con destino al detalle de la actividad', async () => {
    const notificador = { notificar: jest.fn().mockResolvedValue(undefined) };
    await crearAvisoDeArchivado({ notificador, logger: { error: jest.fn() } })(evento);

    expect(notificador.notificar.mock.calls).toEqual([
      [
        'elian',
        { tipo: 'actividadArchivada', texto: textoDelAvisoDeArchivado(evento.nombre), destino: { tipo: 'actividad', id: 'a1' } },
      ],
      [
        'diego',
        { tipo: 'actividadArchivada', texto: textoDelAvisoDeArchivado(evento.nombre), destino: { tipo: 'actividad', id: 'a1' } },
      ],
    ]);
  });

  it('ER2: si no se puede avisar a uno, lo registra y avisa igual a los demás', async () => {
    const notificador = {
      notificar: jest.fn().mockRejectedValueOnce(new Error('Mongo caído')).mockResolvedValue(undefined),
    };
    const logger = { error: jest.fn() };
    await crearAvisoDeArchivado({ notificador, logger })(evento);

    expect(notificador.notificar).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ evento: 'cu41_aviso_archivado_fallido', actividadId: 'a1', usuarioId: 'elian' }),
      expect.any(String),
    );
  });
});
