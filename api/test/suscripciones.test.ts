import { Observable } from '../src/comun/observable';
import { crearEventosDeActividades } from '../src/modulos/actividades/actividades.eventos';
import { crearEventosDeAmigos, EVENTO_AMIGOS_ACTUALIZADOS } from '../src/modulos/amigos/amigos.eventos';
import { conectarSuscripciones, conectarActualizacionesDeActividades, conectarSuscripcionesDeAmigos } from '../src/suscripciones';

const terminarObservadores = () => new Promise((resolve) => setImmediate(resolve));

describe('CU10 → CU08 – actualización de Explorar', () => {
  it('difunde solo el identificador por el canal y elimina la suscripción al cerrar', async () => {
    const eventos = crearEventosDeActividades({ error: jest.fn() });
    const emitirATodos = jest.fn();
    const cerrar = conectarActualizacionesDeActividades(eventos, { emitirATodos });
    eventos.actividadCreada.notificar({ actividadId: 'actividad-1' });
    await terminarObservadores();
    expect(emitirATodos.mock.calls).toEqual([['actividades:actualizadas', { actividadId: 'actividad-1' }]]);
    cerrar();
    eventos.actividadCreada.notificar({ actividadId: 'actividad-2' });
    await terminarObservadores();
    expect(emitirATodos).toHaveBeenCalledTimes(1);
  });
});

describe('Observable (guía, sección 9)', () => {
  it('avisa a cada observador y deja de avisar al que se desuscribió', async () => {
    const observable = new Observable<number>(jest.fn());
    const recibidos: number[] = [];
    const desuscribir = observable.suscribir((valor) => {
      recibidos.push(valor);
    });
    observable.notificar(1);
    await terminarObservadores();
    desuscribir();
    observable.notificar(2);
    await terminarObservadores();
    expect(recibidos).toEqual([1]);
  });

  it('si un observador falla, avisa al manejador y los demás reciben el evento igual', async () => {
    const alFallar = jest.fn();
    const observable = new Observable<string>(alFallar);
    const otro = jest.fn();
    observable.suscribir(() => {
      throw new Error('falla');
    });
    observable.suscribir(otro);
    observable.notificar('evento');
    await terminarObservadores();
    expect(alFallar).toHaveBeenCalledWith(expect.any(Error), 'evento');
    expect(otro).toHaveBeenCalledWith('evento');
  });
});

describe('CU11 – suscripciones', () => {
  const evento = { actividadId: 'a', usuarioId: 'u', organizadorId: 'o', cantidadInvitados: 1 };

  function preparar(notificador: { notificar: jest.Mock } | null) {
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const eventosActividades = crearEventosDeActividades(logger);
    const actividades = {
      buscarDatosDelAviso: jest.fn().mockResolvedValue({
        nombreActividad: 'Surf',
        nombreParticipante: 'Ana',
      }),
    };
    const desuscribir = conectarSuscripciones({ eventosActividades, logger, actividades, notificador });
    return { logger, eventosActividades, desuscribir };
  }

  it('participanteUnido queda registrado en el log y se puede desuscribir', async () => {
    const { logger, eventosActividades, desuscribir } = preparar(null);

    eventosActividades.participanteUnido.notificar(evento);
    await terminarObservadores();
    expect(logger.info).toHaveBeenCalledWith({ evento: 'participante_unido', ...evento }, expect.any(String));

    desuscribir();
    eventosActividades.participanteUnido.notificar(evento);
    await terminarObservadores();
    expect(logger.info).toHaveBeenCalledTimes(1);
  });

  it('con el notificador del CU40, participanteUnido avisa al organizador', async () => {
    const notificador = { notificar: jest.fn().mockResolvedValue(undefined) };
    const { eventosActividades } = preparar(notificador);

    eventosActividades.participanteUnido.notificar(evento);
    await terminarObservadores();
    expect(notificador.notificar).toHaveBeenCalledWith('o', expect.objectContaining({ tipo: 'participanteUnido' }));
  });

  it('CU41 paso 7: con el notificador del CU40, actividadArchivada avisa a cada participante', async () => {
    const notificador = { notificar: jest.fn().mockResolvedValue(undefined) };
    const { eventosActividades } = preparar(notificador);

    eventosActividades.actividadArchivada.notificar({ actividadId: 'a', nombre: 'Vóley', participantes: ['o', 'u'] });
    await terminarObservadores();
    await terminarObservadores();
    expect(notificador.notificar).toHaveBeenCalledWith('o', expect.objectContaining({ tipo: 'actividadArchivada' }));
    expect(notificador.notificar).toHaveBeenCalledWith('u', expect.objectContaining({ tipo: 'actividadArchivada' }));
  });
});

describe('CU06 – suscripciones de amigos', () => {
  function preparar() {
    const eventos = crearEventosDeAmigos({ error: jest.fn() });
    const notificador = { notificar: jest.fn().mockResolvedValue(undefined), retirar: jest.fn().mockResolvedValue(undefined) };
    const emitirAUsuario = jest.fn();
    const usuarios = { buscarPorId: jest.fn().mockResolvedValue({ nombre: 'Ana Pérez' }) };
    const solicitudes = { buscarPorId: jest.fn().mockResolvedValue({ estaPendiente: () => true }) };
    const cerrar = conectarSuscripcionesDeAmigos(eventos, {
      usuarios,
      solicitudes,
      notificador,
      avisador: { emitirAUsuario },
      logger: { warn: jest.fn(), error: jest.fn() },
    });
    return { eventos, notificador, emitirAUsuario, cerrar };
  }

  it('FP paso 5: una solicitud enviada genera la notificación al destinatario', async () => {
    const { eventos, notificador } = preparar();
    eventos.solicitudEnviada.notificar({ solicitudId: 's-1', solicitanteId: 'ana', destinatarioId: 'bruno' });
    await terminarObservadores();
    expect(notificador.notificar).toHaveBeenCalledWith('bruno', expect.objectContaining({ tipo: 'solicitudAmistadRecibida' }));
  });

  it('A1 paso 6: una solicitud aceptada genera la notificación a quien la envió', async () => {
    const { eventos, notificador } = preparar();
    eventos.solicitudAceptada.notificar({ solicitudId: 's-1', solicitanteId: 'ana', destinatarioId: 'bruno' });
    await terminarObservadores();
    expect(notificador.notificar).toHaveBeenCalledWith('ana', expect.objectContaining({ tipo: 'solicitudAmistadAceptada' }));
  });

  it('A4 paso 4 (v3): una solicitud cancelada retira la notificación del destinatario', async () => {
    const { eventos, notificador } = preparar();
    eventos.solicitudCancelada.notificar({ solicitudId: 's-1', solicitanteId: 'ana', destinatarioId: 'bruno' });
    await terminarObservadores();
    expect(notificador.retirar).toHaveBeenCalledWith('bruno', 'solicitudAmistad:s-1');
  });

  it('cualquier cambio avisa en vivo solo al otro usuario, sin datos, y deja de hacerlo al desuscribir', async () => {
    const { eventos, emitirAUsuario, cerrar } = preparar();
    eventos.amistadCambiada.notificar({ autorId: 'ana', otroUsuarioId: 'bruno' });
    await terminarObservadores();
    expect(emitirAUsuario.mock.calls).toEqual([['bruno', EVENTO_AMIGOS_ACTUALIZADOS, {}]]);
    cerrar();
    eventos.amistadCambiada.notificar({ autorId: 'ana', otroUsuarioId: 'bruno' });
    await terminarObservadores();
    expect(emitirAUsuario).toHaveBeenCalledTimes(1);
  });
});

describe('CU31 – suscripciones', () => {
  const evento = { actividadId: 'a', nombreActividad: 'Vóley', usuarioId: 'u', motivo: 'dato privado', cuposLiberados: 2 };

  function preparar(notificador: { notificar: jest.Mock } | null) {
    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const eventosActividades = crearEventosDeActividades(logger);
    const actividades = { buscarDatosDelAviso: jest.fn() };
    const desuscribir = conectarSuscripciones({ eventosActividades, logger, actividades, notificador });
    return { logger, eventosActividades, desuscribir };
  }

  it('participanteRemovido queda en el log sin el motivo (RNF-09)', async () => {
    const { logger, eventosActividades } = preparar(null);

    eventosActividades.participanteRemovido.notificar(evento);
    await terminarObservadores();
    expect(logger.info).toHaveBeenCalledWith(
      { evento: 'participante_removido', actividadId: 'a', usuarioId: 'u', cuposLiberados: 2, conMotivo: true },
      expect.any(String),
    );
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain('dato privado');
  });

  it('con el notificador del CU40, participanteRemovido avisa al removido', async () => {
    const notificador = { notificar: jest.fn().mockResolvedValue(undefined) };
    const { eventosActividades } = preparar(notificador);

    eventosActividades.participanteRemovido.notificar(evento);
    await terminarObservadores();
    expect(notificador.notificar).toHaveBeenCalledWith('u', expect.objectContaining({ tipo: 'participanteRemovido' }));
  });
});
