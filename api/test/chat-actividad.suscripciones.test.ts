import { Observable } from '../src/comun/observable';
import { crearEventosDeActividades } from '../src/modulos/actividades/actividades.eventos';
import type { EventoChatActividad } from '../src/modulos/chat-actividad/chat-actividad.servicio';
import { conectarChatActividad } from '../src/suscripciones';

describe('CU16 RN2 / RNF-21 – permisos y cierres en las pantallas conectadas', () => {
  it('avisa al usuario removido sin difundir mensajes y desconecta todos los observadores', async () => {
    const eventos = new Observable<EventoChatActividad>(jest.fn());
    const actividades = crearEventosDeActividades({ error: jest.fn() });
    const vivo = { emitirAUsuario: jest.fn() };
    const observador = { actualizar: jest.fn() };
    const salir = conectarChatActividad(eventos, observador, actividades, vivo);
    const remocion = { actividadId: 'a', usuarioId: 'u', nombreActividad: 'Salida', motivo: null, cuposLiberados: 1 };
    actividades.participanteRemovido.notificar(remocion);
    await Promise.resolve();
    expect(vivo.emitirAUsuario).toHaveBeenCalledWith('u', 'chatActividad:actualizada', { actividadId: 'a' });
    actividades.actividadArchivada.notificar({ actividadId: 'a', nombre: 'Salida', participantes: ['u', 'v'] });
    await Promise.resolve();
    expect(vivo.emitirAUsuario).toHaveBeenCalledTimes(3);
    salir();
    actividades.participanteRemovido.notificar(remocion);
    await Promise.resolve();
    await Promise.resolve();
    expect(vivo.emitirAUsuario).toHaveBeenCalledTimes(3);
    eventos.notificar({ actividadId: 'a', mensajeId: 'm', emisorId: 'v', enviadoEn: '2026-12-26T19:00:00Z' });
    expect(observador.actualizar).not.toHaveBeenCalled();
  });

  it('CU12: avisa a quien sale de la actividad, para que su chat se cierre', async () => {
    const actividades = crearEventosDeActividades({ error: jest.fn() });
    const vivo = { emitirAUsuario: jest.fn() };
    const eventos = new Observable<EventoChatActividad>(jest.fn());
    conectarChatActividad(eventos, { actualizar: jest.fn() }, actividades, vivo);
    actividades.participanteAbandono.notificar({ actividadId: 'a', usuarioId: 'u', organizadorId: 'o' });
    await Promise.resolve();
    expect(vivo.emitirAUsuario).toHaveBeenCalledTimes(1);
    expect(vivo.emitirAUsuario).toHaveBeenCalledWith('u', 'chatActividad:actualizada', { actividadId: 'a' });
  });
});
