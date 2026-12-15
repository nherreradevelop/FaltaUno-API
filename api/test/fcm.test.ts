import { GoogleAuth } from 'google-auth-library';
import { ErrorPush, Fcm } from '../src/infra/fcm';

describe('CU40 Android – adaptador FCM HTTP v1', () => {
  const aviso = {
    usuarioId: 'yo',
    notificacion: {
      id: '6740d4f2a1b2c3d4e5f60718',
      tipo: 'gastoRegistrado' as const,
      texto: 'Gasto de prueba',
      destino: { tipo: 'actividad' as const, id: 'actividad' },
      leida: false,
      creadaEn: new Date().toISOString(),
    },
  };
  let fetchMock: jest.SpiedFunction<typeof fetch>;
  beforeEach(() => {
    jest.spyOn(GoogleAuth.prototype, 'getAccessToken').mockResolvedValue('credencial-prueba');
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
  });
  afterEach(() => jest.restoreAllMocks());
  it('envía título, texto y destino estructurado al proyecto correcto en el canal Android', async () => {
    await new Fcm('faltauno-android', 'archivo-no-leido-en-prueba').enviar('fcm-token', aviso);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://fcm.googleapis.com/v1/projects/faltauno-android/messages:send',
      expect.any(Object),
    );
    const opciones = fetchMock.mock.calls[0][1]!;
    expect(JSON.parse(opciones.body as string).message).toEqual({
      token: 'fcm-token',
      notification: { title: 'FaltaUno', body: aviso.notificacion.texto },
      data: { usuarioId: 'yo', notificacionId: aviso.notificacion.id, destinoTipo: 'actividad', destinoId: 'actividad' },
      android: { priority: 'high', ttl: '2419200s', notification: { channel_id: 'faltauno', tag: aviso.notificacion.id } },
    });
    expect(opciones.signal).toBeInstanceOf(AbortSignal);
  });
  it.each([
    ['UNREGISTERED', true],
    ['INVALID_ARGUMENT', false],
    ['UNAVAILABLE', false],
  ])('clasifica %s sin filtrar token o credenciales', async (codigo, invalido) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { details: [{ errorCode: codigo }] } }), { status: 400 }));
    await expect(new Fcm('proyecto', 'archivo').enviar('token-secreto', aviso)).rejects.toEqual(new ErrorPush(invalido, codigo));
  });
  it('tolera errores HTTP que no son JSON y los deja para reintentar', async () => {
    fetchMock.mockResolvedValue(new Response('gateway', { status: 503 }));
    await expect(new Fcm('proyecto', 'archivo').enviar('token', aviso)).rejects.toEqual(new ErrorPush(false, '503'));
  });
});
