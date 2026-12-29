import { randomUUID } from 'node:crypto';
import { errores } from '../src/comun/errores';
import type { AccesoChat } from '../src/modulos/chat-actividad/acceso-chat.repositorio';
import { ChatActividadServicio } from '../src/modulos/chat-actividad/chat-actividad.servicio';
import type { MensajeActividad, EnvioActividad } from '../src/modulos/chat-actividad/chat-actividad.repositorio';
import { ChatActividadObservador } from '../src/modulos/chat-actividad/chat-actividad.observador';

const ana = randomUUID(),
  bruno = randomUUID(),
  actividadId = randomUUID();
function preparar() {
  const actividad: AccesoChat = { estado: 'programada', nombre: 'Salida' };
  const miembros = new Set<string>([ana, bruno]);
  const acceso = {
    autorizar: async <T>(_actividadId: string, usuarioId: string, operacion: (a: AccesoChat) => Promise<T>) => {
      if (!miembros.has(usuarioId)) throw errores.prohibido('SIN_ACCESO_CHAT', 'Sin acceso');
      return operacion(actividad);
    },
    destinatarios: jest.fn(async () => [...miembros]),
  };
  const guardados: MensajeActividad[] = [];
  const repo = {
    historial: jest.fn(async () => [...guardados].reverse()),
    guardar: jest.fn(async (envio: EnvioActividad) => {
      const anterior = guardados.find((m) => m.emisorId === envio.emisorId && m.idEnvioCliente === envio.idEnvioCliente);
      if (anterior) return { mensaje: anterior, nuevo: false };
      const mensaje = { ...envio, _id: randomUUID(), secuencia: guardados.length + 1 };
      guardados.push(mensaje);
      return { mensaje, nuevo: true };
    }),
  };
  const usuarios = { buscar: jest.fn(async (ids: string[]) => ids.map((id) => ({ id, nombre: 'Persona', fotoUrl: null }))) };
  const eventos = { notificar: jest.fn() };
  const servicio = new ChatActividadServicio(acceso, repo, usuarios, eventos, 2200);
  return { actividad, miembros, acceso, repo, usuarios, eventos, servicio, guardados };
}

describe('CU16: chat grupal', () => {
  it('FP: persiste antes de avisar, devuelve emisor autenticado y todos los miembros ven el historial', async () => {
    const { servicio, eventos, repo } = preparar();
    const enviado = await servicio.enviar(ana, actividadId, 'Nos vemos', randomUUID());
    expect(enviado.mensaje).toMatchObject({ contenido: 'Nos vemos', emisorId: ana, esPropio: true });
    expect(repo.guardar.mock.invocationCallOrder[0]).toBeLessThan(eventos.notificar.mock.invocationCallOrder[0]);
    expect(eventos.notificar).toHaveBeenCalledWith(expect.objectContaining({ actividadId, emisorId: ana }));
    expect((await servicio.historial(bruno, actividadId)).mensajes[0]).toMatchObject({ contenido: 'Nos vemos', esPropio: false });
  });
  it('A1: nuevo participante ve mensajes anteriores y puede enviar sin sincronizar una lista Mongo', async () => {
    const { servicio, miembros } = preparar();
    await servicio.enviar(ana, actividadId, 'Antes de unirse', randomUUID());
    const nuevo = randomUUID();
    miembros.add(nuevo);
    expect((await servicio.historial(nuevo, actividadId)).mensajes).toHaveLength(1);
    expect((await servicio.enviar(nuevo, actividadId, 'Me sumé', randomUUID())).nuevo).toBe(true);
  });
  it.each(['', ' ', '\n\t', 'a'.repeat(2201), '😀'.repeat(2201)])(
    'E1: no persiste contenido inválido (%#)',
    async (contenido) => {
      const { servicio, repo, eventos } = preparar();
      await expect(servicio.enviar(ana, actividadId, contenido, randomUUID())).rejects.toMatchObject({ estado: 400 });
      expect(repo.guardar).not.toHaveBeenCalled();
      expect(eventos.notificar).not.toHaveBeenCalled();
    },
  );
  it('E1: acepta exactamente el máximo de caracteres Unicode', async () => {
    const { servicio } = preparar();
    expect((await servicio.enviar(ana, actividadId, '😀'.repeat(2200), randomUUID())).nuevo).toBe(true);
  });
  it('E2: revoca lectura y envío incluso si ya tenía abierto el chat', async () => {
    const { servicio, miembros, repo } = preparar();
    await servicio.historial(bruno, actividadId);
    miembros.delete(bruno);
    repo.historial.mockClear();
    await expect(servicio.historial(bruno, actividadId)).rejects.toMatchObject({ estado: 403 });
    await expect(servicio.enviar(bruno, actividadId, 'Ya salí', randomUUID())).rejects.toMatchObject({ estado: 403 });
    expect(repo.historial).not.toHaveBeenCalled();
    expect(repo.guardar).not.toHaveBeenCalled();
  });
  it.each(['archivada', 'cancelada'])('E3: %s conserva historial y rechaza escritura', async (estado) => {
    const { servicio, actividad, repo } = preparar();
    await servicio.enviar(ana, actividadId, 'Anterior', randomUUID());
    actividad.estado = estado;
    expect(await servicio.historial(ana, actividadId)).toMatchObject({
      soloLectura: true,
      mensajes: [expect.objectContaining({ contenido: 'Anterior' })],
    });
    repo.guardar.mockClear();
    await expect(servicio.enviar(ana, actividadId, 'Nuevo', randomUUID())).rejects.toMatchObject({ codigo: 'CHAT_SOLO_LECTURA' });
    expect(repo.guardar).not.toHaveBeenCalled();
  });
  it('admite mensajes en actividades iniciadas', async () => {
    const { servicio, actividad } = preparar();
    actividad.estado = 'iniciada';
    expect((await servicio.enviar(ana, actividadId, 'Llegué', randomUUID())).nuevo).toBe(true);
  });
  it('RN6: un estado desconocido no habilita el envío', async () => {
    const { servicio, actividad, repo } = preparar();
    actividad.estado = 'desconocida';
    expect((await servicio.historial(ana, actividadId)).soloLectura).toBe(true);
    await expect(servicio.enviar(ana, actividadId, 'No', randomUUID())).rejects.toMatchObject({ codigo: 'CHAT_SOLO_LECTURA' });
    expect(repo.guardar).not.toHaveBeenCalled();
  });
  it.each(['archivada', 'cancelada'])(
    'RN5: %s conserva TODO el historial hasta el vencimiento y lo oculta en el límite',
    async (estado) => {
      const { acceso, repo, usuarios, eventos, actividad } = preparar();
      let ahora = new Date('2026-01-01T12:00:00Z');
      const servicio = new ChatActividadServicio(acceso, repo, usuarios, eventos, 2200, 2, () => ahora);
      await servicio.enviar(ana, actividadId, 'Mensaje anterior al cierre', randomUUID());
      actividad.estado = estado;
      actividad.fechaArchivado = new Date('2026-08-31T12:00:00Z');
      actividad.fechaCancelacion = new Date('2026-08-31T12:00:00Z');
      ahora = new Date('2026-10-31T11:59:59.999Z');
      expect(await servicio.historial(bruno, actividadId)).toMatchObject({
        soloLectura: true,
        historialVencido: false,
        retencionMeses: 2,
        mensajes: [expect.objectContaining({ contenido: 'Mensaje anterior al cierre' })],
      });
      ahora = new Date('2026-10-31T12:00:00Z');
      repo.historial.mockClear();
      expect(await servicio.historial(bruno, actividadId)).toMatchObject({
        historialVenceEn: ahora.toISOString(),
        historialVencido: true,
        mensajes: [],
      });
      expect(repo.historial).not.toHaveBeenCalled();
      // Aunque ya venció, la autorización sigue aplicándose antes de devolver cualquier dato.
      await expect(servicio.historial(randomUUID(), actividadId)).rejects.toMatchObject({ estado: 403 });
    },
  );
  it('RN4: el límite de caracteres se toma de la configuración recibida', async () => {
    const { acceso, repo, usuarios, eventos } = preparar();
    const servicio = new ChatActividadServicio(acceso, repo, usuarios, eventos, 3);
    expect((await servicio.historial(ana, actividadId)).maxCaracteres).toBe(3);
    await expect(servicio.enviar(ana, actividadId, '1234', randomUUID())).rejects.toMatchObject({ estado: 400 });
    expect((await servicio.enviar(ana, actividadId, '123', randomUUID())).nuevo).toBe(true);
  });
  it('ER1: no notifica si falla la persistencia; permite reintentar el mismo contenido', async () => {
    const { servicio, repo, eventos, guardados } = preparar();
    repo.guardar.mockRejectedValueOnce(new Error('Infraestructura'));
    const envio = randomUUID();
    await expect(servicio.enviar(ana, actividadId, 'Reintento', envio)).rejects.toThrow('Infraestructura');
    expect(guardados).toHaveLength(0);
    expect(eventos.notificar).not.toHaveBeenCalled();
    expect((await servicio.enviar(ana, actividadId, 'Reintento', envio)).nuevo).toBe(true);
  });
  it('reintentos no duplican mensaje ni aviso y no permiten reutilizar una clave para otro texto/actividad', async () => {
    const { servicio, eventos, guardados } = preparar();
    const envio = randomUUID();
    const primero = await servicio.enviar(ana, actividadId, 'Hola', envio);
    expect(await servicio.enviar(ana, actividadId, 'Hola', envio)).toEqual({ mensaje: primero.mensaje, nuevo: false });
    await expect(servicio.enviar(ana, actividadId, 'Otro', envio)).rejects.toMatchObject({ codigo: 'ENVIO_REUTILIZADO' });
    await expect(servicio.enviar(ana, randomUUID(), 'Hola', envio)).rejects.toMatchObject({ codigo: 'ENVIO_REUTILIZADO' });
    expect(guardados).toHaveLength(1);
    expect(eventos.notificar).toHaveBeenCalledTimes(1);
  });
  it('historial: 20 mensajes cronológicos, cursor estable y continuación hacia adelante', async () => {
    const { servicio, repo } = preparar();
    for (let i = 0; i < 21; i++) await servicio.enviar(ana, actividadId, String(i), randomUUID());
    const pagina = await servicio.historial(ana, actividadId);
    expect(pagina.mensajes.map((m) => m.secuencia)).toEqual(Array.from({ length: 20 }, (_, i) => i + 2));
    expect(pagina.antesDe).toBe(2);
    repo.historial.mockResolvedValueOnce([...(await repo.historial())].reverse());
    const adelante = await servicio.historial(ana, actividadId, undefined, 0);
    expect(adelante.despuesDe).toBe(20);
    expect(adelante.mensajes[0].secuencia).toBe(1);
  });
  it('anonimiza el perfil visible de autores cuya cuenta fue cerrada', async () => {
    const { servicio, usuarios } = preparar();
    await servicio.enviar(ana, actividadId, 'Mensaje histórico', randomUUID());
    usuarios.buscar.mockResolvedValueOnce([]);
    expect((await servicio.historial(bruno, actividadId)).mensajes[0]).toMatchObject({
      emisorId: null,
      emisor: { id: null, nombre: 'Usuario eliminado' },
    });
  });
});

describe('CU16 ER2: observador', () => {
  it('continúa otros canales/destinatarios si falla un aviso; respeta silencios y no notifica al emisor por push', async () => {
    const acceso = { destinatarios: jest.fn().mockResolvedValue([ana, bruno, 'silenciado', 'otro']) };
    const vivo = {
      emitirAUsuario: jest.fn().mockImplementation((id: string) => {
        if (id === bruno) throw new Error('socket');
      }),
    };
    const push = { encolar: jest.fn().mockRejectedValueOnce(new Error('push')).mockResolvedValue(undefined) };
    const logger = { error: jest.fn() };
    const silencios = { estaSilenciada: jest.fn(async (id: string) => id === 'silenciado') };
    await new ChatActividadObservador(acceso, vivo, logger, push, silencios).actualizar({
      actividadId,
      emisorId: ana,
      mensajeId: randomUUID(),
      enviadoEn: new Date().toISOString(),
    });
    expect(vivo.emitirAUsuario).toHaveBeenCalledTimes(4);
    expect(push.encolar).toHaveBeenCalledTimes(2);
    expect(silencios.estaSilenciada).toHaveBeenCalledWith(bruno, actividadId);
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(vivo.emitirAUsuario.mock.calls)).not.toContain('contenido');
  });
});
