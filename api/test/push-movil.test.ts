import { PushMovil } from '../src/infra/push-movil';
import { ErrorPush } from '../src/infra/fcm';

describe('CU07 – push móvil sin contenido privado', () => {
  const aviso = {
    usuarioId: 'usuario',
    notificacion: {
      id: 'mensaje',
      tipo: 'mensajePrivado' as const,
      texto: 'Recibiste un mensaje nuevo.',
      destino: { tipo: 'conversacion' as const, id: 'conversacion' },
      leida: false,
      creadaEn: new Date().toISOString(),
    },
  };
  afterEach(() => jest.restoreAllMocks());

  it('Android reutiliza el emisor FCM', async () => {
    const fcm = { enviar: jest.fn().mockResolvedValue(undefined) };
    await new PushMovil(fcm).enviar('fcm-token', aviso);
    expect(fcm.enviar).toHaveBeenCalledWith('fcm-token', aviso);
    await expect(new PushMovil().enviar('fcm-token', aviso)).rejects.toEqual(new ErrorPush(false, 'FCM_SIN_CONFIGURAR'));
  });
  it('iOS envía el aviso genérico con destino al chat', async () => {
    const peticion = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ data: { status: 'ok', id: 'ticket' } })));
    await new PushMovil().enviar('ExpoPushToken[prueba]', aviso);
    const cuerpo = JSON.parse(peticion.mock.calls[0][1]!.body as string);
    expect(cuerpo.body).toBe('Recibiste un mensaje nuevo.');
    expect(cuerpo.data).toMatchObject({ destinoTipo: 'conversacion', destinoId: 'conversacion', usuarioId: 'usuario' });
  });
  it('retira un token iOS inválido y reintenta una indisponibilidad del proveedor', async () => {
    const peticion = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ data: { status: 'error', details: { error: 'DeviceNotRegistered' } } })));
    await expect(new PushMovil().enviar('ExpoPushToken[prueba]', aviso)).rejects.toEqual(
      new ErrorPush(true, 'DeviceNotRegistered'),
    );
    peticion.mockResolvedValue(new Response(JSON.stringify({ data: { status: 'error' } }), { status: 503 }));
    await expect(new PushMovil().enviar('ExpoPushToken[prueba]', aviso)).rejects.toEqual(new ErrorPush(false, 'EXPO_ERROR'));
  });
});
