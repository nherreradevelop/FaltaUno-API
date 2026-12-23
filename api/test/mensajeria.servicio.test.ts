import { randomUUID } from 'node:crypto';
import { Observable } from '../src/comun/observable';
import { Mensaje, vencimientoMensaje } from '../src/modulos/mensajeria/mensaje.entidad';
import { esquemaEnviarMensaje, esquemaPaginaMensajes } from '../src/modulos/mensajeria/mensajeria.dto';
import type { EventoMensajeria } from '../src/modulos/mensajeria/mensajeria.eventos';
import type { Conversacion, MensajeriaRepositorio, ResumenConversacion } from '../src/modulos/mensajeria/mensajeria.repositorio';
import { MensajeriaServicio } from '../src/modulos/mensajeria/mensajeria.servicio';
import { MensajeriaObservador } from '../src/modulos/mensajeria/mensajeria.observador';
import { conectarMensajeria } from '../src/suscripciones';

const ana = randomUUID(),
  bruno = randomUUID(),
  tercero = randomUUID(),
  chatId = randomUUID();
const ahora = new Date('2026-08-31T17:45:00.000Z');
const chat: Conversacion = {
  _id: chatId,
  participantes: [ana, bruno],
  leidoHasta: {},
  secuencia: 30,
  ultimoEn: ahora,
  cerrada: false,
};
const mensaje = (secuencia = 1) =>
  new Mensaje(randomUUID(), chatId, ana, bruno, 'Vamos mañana', secuencia, ahora, vencimientoMensaje(ahora), randomUUID());
const resumen = (): ResumenConversacion => ({ ...chat, ultimo: [], pendientes: [] });
function preparar() {
  const repo = {
    buscar: jest.fn().mockResolvedValue(chat),
    buscarPar: jest.fn().mockResolvedValue(null),
    listar: jest.fn().mockResolvedValue([]),
    resumen: jest.fn().mockResolvedValue(null),
    historial: jest.fn().mockResolvedValue([]),
    guardar: jest.fn().mockResolvedValue({ mensaje: mensaje(), nuevo: true }),
    envioAnterior: jest.fn().mockResolvedValue(null),
    contarNoLeidas: jest.fn().mockResolvedValue(2),
    marcarLeida: jest.fn().mockResolvedValue(undefined),
    anonimizar: jest.fn().mockResolvedValue([{ conversacionId: chatId, usuarioId: bruno }]),
  } satisfies {
    [
      K in keyof Pick<
        MensajeriaRepositorio,
        | 'buscar'
        | 'buscarPar'
        | 'listar'
        | 'resumen'
        | 'historial'
        | 'guardar'
        | 'envioAnterior'
        | 'contarNoLeidas'
        | 'marcarLeida'
        | 'anonimizar'
      >
    ]: jest.Mock;
  };
  const usuarios = {
    buscar: jest.fn().mockResolvedValue([
      { id: ana, nombre: 'Ana', fotoUrl: null },
      { id: bruno, nombre: 'Bruno', fotoUrl: null },
    ]),
  };
  const eventos = { notificar: jest.fn() };
  const servicio = new MensajeriaServicio(repo, usuarios, eventos, 2200, () => ahora);
  return { repo, usuarios, eventos, servicio };
}

describe('CU07 – Mensajería privada', () => {
  it('FP: confirma antes de emitir y expone un DTO sin IDs privados', async () => {
    const { servicio, repo, eventos } = preparar();
    const salida = await servicio.enviar(ana, bruno, 'Vamos mañana', randomUUID());
    expect(salida.mensaje.esPropio).toBe(true);
    expect(salida.mensaje).not.toHaveProperty('emisorId');
    expect(eventos.notificar).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'mensajeEnviado' }));
    expect(repo.guardar.mock.invocationCallOrder[0]).toBeLessThan(eventos.notificar.mock.invocationCallOrder[0]);
  });
  it.each(['', '  \n ', 'a'.repeat(2201)])('E1: rechaza texto inválido y no escribe', async (texto) => {
    const { servicio, repo } = preparar();
    await expect(servicio.enviar(ana, bruno, texto, randomUUID())).rejects.toMatchObject({ estado: 400 });
    expect(repo.guardar).not.toHaveBeenCalled();
  });
  it('E1: admite 2200 caracteres Unicode y valida la forma del identificador', () => {
    expect(esquemaEnviarMensaje.safeParse({ contenido: '😀'.repeat(2200), idEnvioCliente: randomUUID() }).success).toBe(true);
    expect(esquemaEnviarMensaje.safeParse({ contenido: 'hola', idEnvioCliente: 'incorrecto' }).success).toBe(false);
    expect(esquemaPaginaMensajes.safeParse({ antesDe: 10, despuesDe: 5 }).success).toBe(false);
  });
  it('E2 aplazada: no consulta amistad; basta con cuentas activas', async () => {
    const { servicio, usuarios } = preparar();
    await servicio.enviar(ana, bruno, 'Vamos mañana', randomUUID());
    expect(usuarios.buscar).toHaveBeenCalledWith([ana, bruno]);
  });
  it('ER1: falla la persistencia, no emite ni confirma el mensaje', async () => {
    const { servicio, repo, eventos } = preparar();
    repo.guardar.mockRejectedValue(new Error('Mongo no disponible'));
    await expect(servicio.enviar(ana, bruno, 'Vamos mañana', randomUUID())).rejects.toThrow();
    expect(eventos.notificar).not.toHaveBeenCalled();
  });
  it('RNF-10: una respuesta perdida devuelve el mismo mensaje sin volver a avisar', async () => {
    const { servicio, repo, eventos } = preparar();
    const previo = mensaje();
    repo.envioAnterior.mockResolvedValue(previo);
    const salida = await servicio.enviar(ana, bruno, previo.contenido, previo.idEnvioCliente);
    expect(salida.mensaje.id).toBe(previo.id);
    expect(salida.nuevo).toBe(false);
    expect(repo.guardar).not.toHaveBeenCalled();
    expect(eventos.notificar).not.toHaveBeenCalled();
  });
  it('RNF-10: rechaza reutilización con distinto texto, destinatario y una colisión concurrente', async () => {
    const { servicio, repo } = preparar();
    const previo = mensaje();
    repo.envioAnterior.mockResolvedValue(previo);
    await expect(servicio.enviar(ana, bruno, 'Otro', previo.idEnvioCliente)).rejects.toMatchObject({ estado: 409 });
    await expect(servicio.enviar(ana, tercero, previo.contenido, previo.idEnvioCliente)).rejects.toMatchObject({ estado: 409 });
    repo.envioAnterior.mockResolvedValue(null);
    repo.guardar.mockResolvedValue({ mensaje: previo, nuevo: false });
    await expect(servicio.enviar(ana, tercero, previo.contenido, previo.idEnvioCliente)).rejects.toMatchObject({ estado: 409 });
  });
  it('rechaza envíos de cuenta cerrada y a cuenta cerrada', async () => {
    const { servicio, usuarios } = preparar();
    usuarios.buscar.mockResolvedValue([]);
    await expect(servicio.enviar(ana, bruno, 'Hola', randomUUID())).rejects.toMatchObject({ estado: 401 });
    usuarios.buscar.mockResolvedValue([{ id: ana, nombre: 'Ana', fotoUrl: null }]);
    await expect(servicio.enviar(ana, bruno, 'Hola', randomUUID())).rejects.toMatchObject({ estado: 409 });
    await expect(servicio.enviar(ana, ana, 'Hola', randomUUID())).rejects.toMatchObject({ estado: 400 });
  });
  it('FP1: abrir no persiste un chat vacío y no permite conversar consigo mismo', async () => {
    const { servicio, repo, usuarios } = preparar();
    usuarios.buscar.mockResolvedValue([{ id: bruno, nombre: 'Bruno', fotoUrl: null }]);
    expect(await servicio.abrir(ana, bruno)).toMatchObject({ id: null, soloLectura: false });
    expect(repo.guardar).not.toHaveBeenCalled();
    await expect(servicio.abrir(ana, ana)).rejects.toMatchObject({ estado: 400 });
    usuarios.buscar.mockResolvedValue([]);
    await expect(servicio.abrir(ana, bruno)).rejects.toMatchObject({ estado: 404 });
  });
  it('RN1/CU33: historial ajeno responde 404; cuenta eliminada conserva historial sin identidad', async () => {
    const { servicio, repo, usuarios } = preparar();
    repo.buscar.mockResolvedValue(null);
    await expect(servicio.historial(tercero, chatId)).rejects.toMatchObject({ estado: 404 });
    repo.buscar.mockResolvedValue(chat);
    usuarios.buscar.mockResolvedValue([]);
    repo.historial.mockResolvedValue([mensaje()]);
    expect((await servicio.historial(ana, chatId)).conversacion).toMatchObject({
      soloLectura: true,
      interlocutor: { id: null, nombre: 'Usuario eliminado', fotoUrl: null },
    });
    repo.buscarPar.mockResolvedValue(chat);
    expect((await servicio.abrir(ana, bruno)).soloLectura).toBe(true);
  });
  it('A1: diez conversaciones, cursor estable y una consulta por lote de perfiles', async () => {
    const { servicio, repo, usuarios } = preparar();
    repo.listar.mockResolvedValue(Array.from({ length: 11 }, () => resumen()));
    const salida = await servicio.listar(ana);
    expect(salida.conversaciones).toHaveLength(10);
    expect(salida.cursor).toBe(`${ahora.toISOString()}|${chatId}`);
    expect(usuarios.buscar).toHaveBeenCalledTimes(1);
  });
  it('FP2/RN2: veinte mensajes cronológicos y cursores para anteriores y recuperación', async () => {
    const { servicio, repo } = preparar();
    repo.historial.mockResolvedValue(Array.from({ length: 21 }, (_, i) => mensaje(30 - i)));
    const salida = await servicio.historial(ana, chatId);
    expect(salida.mensajes.map((m) => m.secuencia)).toEqual(Array.from({ length: 20 }, (_, i) => i + 11));
    expect(salida.antesDe).toBe(11);
    repo.historial.mockResolvedValue(Array.from({ length: 21 }, (_, i) => mensaje(i + 1)));
    expect((await servicio.historial(ana, chatId, undefined, 0)).despuesDe).toBe(20);
  });
  it('lectura: solo avanza hasta lo mostrado y avisa únicamente si cambió', async () => {
    const { servicio, repo, eventos } = preparar();
    await expect(servicio.leer(ana, chatId, 31)).rejects.toMatchObject({ estado: 400 });
    expect(await servicio.leer(ana, chatId, 18)).toEqual({ cantidad: 2 });
    expect(repo.marcarLeida).toHaveBeenCalledWith(chatId, ana, 18);
    repo.buscar.mockResolvedValue({ ...chat, leidoHasta: { [ana]: 20 } });
    eventos.notificar.mockClear();
    await servicio.leer(ana, chatId, 15);
    expect(eventos.notificar).not.toHaveBeenCalled();
  });
  it('CU33: anonimiza y avisa a los otros participantes', async () => {
    const { servicio, repo, eventos } = preparar();
    await servicio.anonimizarUsuario(ana);
    expect(repo.anonimizar).toHaveBeenCalledWith(ana);
    expect(eventos.notificar).toHaveBeenCalledWith({ tipo: 'conversacionAnonimizada', conversacionId: chatId, usuarioId: bruno });
  });
  it.each([
    ['2026-08-31T17:45:00.000Z', '2027-02-28T17:45:00.000Z'],
    ['2027-08-31T17:45:00.000Z', '2028-02-29T17:45:00.000Z'],
    ['2026-12-18T12:00:00.000Z', '2027-06-18T12:00:00.000Z'],
  ])('retención: %s vence en %s', (envio, vence) => {
    expect(vencimientoMensaje(new Date(envio)).toISOString()).toBe(vence);
  });
  it('ER2: un push fallido no afecta la confirmación ni el aviso en vivo, y no expone el contenido', async () => {
    const vivo = { emitirAUsuario: jest.fn() },
      push = { encolar: jest.fn().mockRejectedValue(new Error('FCM caído')) };
    const errores = jest.fn(),
      eventos = new Observable<EventoMensajeria>(errores);
    const observador = new MensajeriaObservador(vivo, push);
    const desconectar = conectarMensajeria(eventos, observador);
    const { servicio: base, ...dobles } = preparar();
    void base;
    const servicio = new MensajeriaServicio(dobles.repo, dobles.usuarios, eventos, 2200, () => ahora);
    await expect(servicio.enviar(ana, bruno, 'Vamos mañana', randomUUID())).resolves.toMatchObject({ nuevo: true });
    await new Promise((resolver) => setImmediate(resolver));
    expect(vivo.emitirAUsuario).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(push.encolar.mock.calls)).not.toContain('Vamos mañana');
    expect(errores).toHaveBeenCalledTimes(1);
    desconectar();
  });
});
