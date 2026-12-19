import { ErrorPush } from '../src/infra/fcm';
import { hashSesionPush, PushServicio } from '../src/modulos/notificaciones/push.servicio';
import type { EntregaPush, DispositivoPush } from '../src/modulos/notificaciones/push.repositorio';

const aviso = {
  usuarioId: 'yo',
  notificacion: {
    id: '6740d4f2a1b2c3d4e5f60718',
    tipo: 'gastoRegistrado' as const,
    texto: 'Aviso',
    destino: null,
    leida: false,
    creadaEn: new Date().toISOString(),
  },
};
const entrega: EntregaPush = {
  ...aviso,
  _id: 'entrega',
  instalacionId: 'instalacion',
  sesionHash: hashSesionPush('sesion'),
  intentos: 1,
  disponibleEn: new Date(),
  bloqueoHasta: new Date(),
  reserva: 'reserva',
  finalizada: false,
  venceEn: new Date(),
};
const dispositivo: DispositivoPush = {
  _id: 'instalacion',
  usuarioId: 'yo',
  sesionHash: entrega.sesionHash,
  token: 'token-fcm-privado',
  actualizadoEn: new Date(),
};
function armar() {
  const repo = {
    registrar: jest.fn(),
    eliminar: jest.fn(),
    dispositivo: jest.fn().mockResolvedValue(dispositivo),
    reclamar: jest.fn().mockResolvedValueOnce(entrega).mockResolvedValue(null),
    finalizar: jest.fn(),
    retirarToken: jest.fn(),
    reintentar: jest.fn(),
    encolar: jest.fn(),
  };
  const sesiones = { buscarUsuarioIdPorHash: jest.fn().mockResolvedValue('yo') };
  const emisor = { enviar: jest.fn() };
  const logger = { warn: jest.fn(), error: jest.fn() };
  return { repo, sesiones, emisor, logger, servicio: new PushServicio(repo, sesiones, emisor, logger) };
}

describe('CU40 Android – entregas push', () => {
  it('registra y elimina con cuenta y hash de sesión, sin persistir la sesión original', async () => {
    const { repo, servicio } = armar();
    await servicio.registrar('yo', 'sesion', 'instalacion', 'fcm');
    expect(repo.registrar).toHaveBeenCalledWith({ ...dispositivo, token: 'fcm', actualizadoEn: expect.any(Date) });
    await servicio.eliminar('yo', 'sesion', 'instalacion');
    expect(repo.eliminar).toHaveBeenCalledWith('instalacion', 'yo', entrega.sesionHash);
    expect(entrega.sesionHash).not.toContain('sesion');
  });
  it('envía solo a la instalación de la cuenta con la sesión vigente', async () => {
    const { repo, servicio, emisor, sesiones } = armar();
    await servicio.procesar();
    expect(sesiones.buscarUsuarioIdPorHash).toHaveBeenCalledWith(entrega.sesionHash);
    expect(emisor.enviar).toHaveBeenCalledWith(dispositivo.token, entrega);
    expect(repo.finalizar).toHaveBeenCalledWith(entrega);
    expect(repo.reintentar).not.toHaveBeenCalled();
  });
  it.each([null, { ...dispositivo, usuarioId: 'otro' }, { ...dispositivo, sesionHash: 'otra-sesion' }])(
    'RN6: descarta una instalación eliminada, de otra cuenta o sesión (%p)',
    async (actual) => {
      const { repo, servicio, emisor } = armar();
      repo.dispositivo.mockResolvedValue(actual);
      await servicio.procesar();
      expect(emisor.enviar).not.toHaveBeenCalled();
      expect(repo.finalizar).toHaveBeenCalledWith(entrega);
    },
  );
  it.each([null, 'otro'])('RN6: no envía con sesión vencida o de otro usuario (%p)', async (usuario) => {
    const { repo, servicio, sesiones, emisor } = armar();
    sesiones.buscarUsuarioIdPorHash.mockResolvedValue(usuario);
    await servicio.procesar();
    expect(emisor.enviar).not.toHaveBeenCalled();
    expect(repo.finalizar).toHaveBeenCalledWith(entrega);
  });
  it('elimina únicamente el token que FCM declaró inválido', async () => {
    const { repo, servicio, emisor } = armar();
    emisor.enviar.mockRejectedValue(new ErrorPush(true, 'UNREGISTERED'));
    await servicio.procesar();
    expect(repo.retirarToken).toHaveBeenCalledWith(dispositivo._id, dispositivo.token);
    expect(repo.finalizar).toHaveBeenCalledWith(entrega);
    expect(repo.reintentar).not.toHaveBeenCalled();
  });
  it('reintenta fallos de red/FCM sin borrar tokens ni loguear el contenido del error', async () => {
    const { repo, servicio, emisor, logger } = armar();
    emisor.enviar.mockRejectedValue(new Error('token-fcm-privado credencial-privada'));
    await servicio.procesar();
    expect(repo.reintentar).toHaveBeenCalledWith(entrega, expect.any(Date));
    expect(repo.retirarToken).not.toHaveBeenCalled();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(/privad/);
  });
  it('una falla de Redis reintenta y nunca intenta el envío', async () => {
    const { repo, servicio, emisor, sesiones } = armar();
    sesiones.buscarUsuarioIdPorHash.mockRejectedValue(new Error('redis'));
    await servicio.procesar();
    expect(emisor.enviar).not.toHaveBeenCalled();
    expect(repo.reintentar).toHaveBeenCalled();
  });
  it('no procesa dos veces simultáneamente y libera el intervalo al detener', async () => {
    const { repo, servicio, emisor } = armar();
    let liberar!: () => void;
    emisor.enviar.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          liberar = resolve;
        }),
    );
    const procesando = servicio.procesar();
    await new Promise((resolve) => setImmediate(resolve));
    await servicio.procesar();
    expect(repo.reclamar).toHaveBeenCalledTimes(1);
    liberar();
    await procesando;
    const detener = servicio.iniciar();
    detener();
    await new Promise((resolve) => setImmediate(resolve));
    const cantidad = repo.reclamar.mock.calls.length;
    await servicio.procesar();
    expect(repo.reclamar).toHaveBeenCalledTimes(cantidad);
  });
});

describe('CU20 RN3 – push pendientes de una actividad silenciada', () => {
  const entregaDeActividad: EntregaPush = {
    ...entrega,
    notificacion: { ...entrega.notificacion, destino: { tipo: 'actividad', id: 'actividad-1' } },
  };

  function armarConSilencio(silenciada: boolean) {
    const base = armar();
    base.repo.reclamar = jest.fn().mockResolvedValueOnce(entregaDeActividad).mockResolvedValue(null);
    const silencios = { estaSilenciada: jest.fn().mockResolvedValue(silenciada) };
    const servicio = new PushServicio(base.repo, base.sesiones, base.emisor, base.logger, silencios);
    return { ...base, silencios, servicio };
  }

  it('si se silenció después de encolar, se descarta sin enviarlo', async () => {
    const { repo, emisor, silencios, servicio } = armarConSilencio(true);
    await servicio.procesar();
    expect(silencios.estaSilenciada).toHaveBeenCalledWith('yo', 'actividad-1');
    expect(emisor.enviar).not.toHaveBeenCalled();
    expect(repo.finalizar).toHaveBeenCalledWith(entregaDeActividad);
  });

  it('sin silencio se envía como siempre', async () => {
    const { emisor, servicio } = armarConSilencio(false);
    await servicio.procesar();
    expect(emisor.enviar).toHaveBeenCalledWith(dispositivo.token, entregaDeActividad);
  });
});
