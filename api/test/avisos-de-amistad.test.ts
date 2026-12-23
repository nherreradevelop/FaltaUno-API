import { ESPERAS_ENTRE_REINTENTOS_MS } from '../src/modulos/actividades/aviso-al-organizador';
import { crearAvisosDeAmistad, type NotificadorDeAmistad } from '../src/modulos/amigos/avisos-de-amistad';
import { crearUsuarioGuardado, UsuariosEnMemoria } from './dobles';
import { AmigosEnMemoria, crearAmistadGuardada } from './dobles-amigos';

const EVENTO = { solicitudId: 'solicitud-1', solicitanteId: 'ana', destinatarioId: 'bruno' };

function solicitudPendiente() {
  return crearAmistadGuardada({ id: 'solicitud-1', solicitanteId: 'ana', destinatarioId: 'bruno' });
}

function preparar(
  usuarios = new UsuariosEnMemoria([
    crearUsuarioGuardado({ id: 'ana' }),
    crearUsuarioGuardado({ id: 'bruno', nombre: 'Bruno Silva' }),
  ]),
  solicitudes = new AmigosEnMemoria([solicitudPendiente()]),
) {
  const notificador = {
    notificar: jest.fn<ReturnType<NotificadorDeAmistad['notificar']>, Parameters<NotificadorDeAmistad['notificar']>>(),
    retirar: jest.fn<ReturnType<NotificadorDeAmistad['retirar']>, Parameters<NotificadorDeAmistad['retirar']>>(),
  };
  notificador.notificar.mockResolvedValue(undefined);
  notificador.retirar.mockResolvedValue(undefined);
  const logger = { warn: jest.fn(), error: jest.fn() };
  const esperas: number[] = [];
  const esperar = jest.fn(async (milisegundos: number) => {
    esperas.push(milisegundos);
  });
  const avisos = crearAvisosDeAmistad({ usuarios, solicitudes, notificador, logger, esperar });
  return { avisos, notificador, logger, esperas };
}

describe('CU06 – avisos de amistad (observadores)', () => {
  it('FP paso 5: avisa al destinatario con el nombre de quien la envió y lo lleva a las solicitudes recibidas (v2)', async () => {
    const { avisos, notificador } = preparar();
    await avisos.alEnviarSolicitud(EVENTO);
    expect(notificador.notificar).toHaveBeenCalledWith('bruno', {
      tipo: 'solicitudAmistadRecibida',
      texto: 'Ana Pérez te envió una solicitud de amistad.',
      destino: { tipo: 'solicitudesAmistad' },
      claveEntrega: 'solicitudAmistad:solicitud-1',
    });
  });

  it('FP paso 5 (v3): si la solicitud ya se canceló o se respondió antes de avisar, no se crea la notificación', async () => {
    const cancelada = preparar(undefined, new AmigosEnMemoria([]));
    await cancelada.avisos.alEnviarSolicitud(EVENTO);
    expect(cancelada.notificador.notificar).not.toHaveBeenCalled();

    const aceptada = preparar(undefined, new AmigosEnMemoria([{ ...solicitudPendiente(), estado: 'aceptada' }]));
    await aceptada.avisos.alEnviarSolicitud(EVENTO);
    expect(aceptada.notificador.notificar).not.toHaveBeenCalled();
  });

  it('A4 paso 4 (v3): al cancelar, retira la notificación de solicitud recibida del destinatario', async () => {
    const { avisos, notificador } = preparar();
    await avisos.alCancelarSolicitud(EVENTO);
    expect(notificador.retirar).toHaveBeenCalledWith('bruno', 'solicitudAmistad:solicitud-1');
  });

  it('A4 paso 4 / ER2 (v3): si retirarla falla, registra y reintenta con las esperas acordadas', async () => {
    const { avisos, notificador, logger, esperas } = preparar();
    notificador.retirar.mockRejectedValueOnce(new Error('MongoDB no responde')).mockResolvedValueOnce(undefined);
    await avisos.alCancelarSolicitud(EVENTO);
    expect(notificador.retirar).toHaveBeenCalledTimes(2);
    expect(esperas).toEqual([ESPERAS_ENTRE_REINTENTOS_MS[0]]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ evento: 'cu06_retiro_aviso_solicitud_fallido', quedanReintentos: true }),
      expect.any(String),
    );
  });

  it('A1 paso 6: avisa a quien la envió que fue aceptada y lo lleva al perfil de quien aceptó', async () => {
    const { avisos, notificador } = preparar();
    await avisos.alAceptarSolicitud(EVENTO);
    expect(notificador.notificar).toHaveBeenCalledWith('ana', {
      tipo: 'solicitudAmistadAceptada',
      texto: 'Bruno Silva aceptó tu solicitud de amistad.',
      destino: { tipo: 'usuario', id: 'bruno' },
    });
  });

  it('ER2: si la notificación falla, registra cada intento y reintenta con las esperas acordadas', async () => {
    const { avisos, notificador, logger, esperas } = preparar();
    notificador.notificar.mockRejectedValue(new Error('MongoDB no responde'));

    await avisos.alEnviarSolicitud(EVENTO);

    expect(notificador.notificar).toHaveBeenCalledTimes(ESPERAS_ENTRE_REINTENTOS_MS.length + 1);
    expect(esperas).toEqual(ESPERAS_ENTRE_REINTENTOS_MS);
    expect(logger.error).toHaveBeenLastCalledWith(
      expect.objectContaining({ evento: 'cu06_aviso_solicitud_fallido', quedanReintentos: false, solicitudId: 'solicitud-1' }),
      expect.any(String),
    );
  });

  it('ER2: si un reintento funciona, deja de reintentar', async () => {
    const { avisos, notificador, esperas } = preparar();
    notificador.notificar.mockRejectedValueOnce(new Error('MongoDB no responde')).mockResolvedValueOnce(undefined);
    await avisos.alAceptarSolicitud(EVENTO);
    expect(notificador.notificar).toHaveBeenCalledTimes(2);
    expect(esperas).toEqual([ESPERAS_ENTRE_REINTENTOS_MS[0]]);
  });

  it('CU33: si quien generó el aviso cerró su cuenta en el medio, no se avisa', async () => {
    const { avisos, notificador, logger } = preparar(new UsuariosEnMemoria([]));
    await avisos.alEnviarSolicitud(EVENTO);
    expect(notificador.notificar).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });
});
