import type { Pool } from 'pg';
import { vencimientoHistorial, type PeriodoHistorialChat } from '../src/modulos/chat-actividad/chat-actividad.politica';
import { RetencionChatActividad } from '../src/modulos/chat-actividad/chat-actividad.retencion';

describe('CU16 RN5/RNF-16: período del historial grupal', () => {
  it.each(['programada', 'iniciada'])('no vence mensajes de actividades %s aunque tengan una fecha vieja', (estado) => {
    expect(vencimientoHistorial({ estado, fechaArchivado: new Date('2020-01-01Z') }, 6)).toBeNull();
  });
  it.each(['archivada', 'cancelada'])('calcula meses calendario y ajusta fin de mes para %s', (estado) => {
    const cierre = new Date('2026-08-31T15:24:00Z');
    expect(vencimientoHistorial({ estado, fechaArchivado: cierre, fechaCancelacion: cierre }, 6)?.toISOString()).toBe(
      '2027-02-28T15:24:00.000Z',
    );
  });
  it('conserva el 29 de febrero cuando corresponde y no inventa una fecha faltante', () => {
    expect(
      vencimientoHistorial({ estado: 'archivada', fechaArchivado: new Date('2027-08-31T10:00:00Z') }, 6)?.toISOString(),
    ).toBe('2028-02-29T10:00:00.000Z');
    expect(vencimientoHistorial({ estado: 'archivada' }, 6)).toBeNull();
    expect(vencimientoHistorial({ estado: 'cancelada', fechaArchivado: new Date('2020-01-01Z') }, 6)).toBeNull();
  });
});

function preparar() {
  const ahora = new Date('2027-03-01T12:00:00Z');
  const filas: (PeriodoHistorialChat & { id: string })[] = [
    { id: 'archivada', estado: 'archivada', fechaArchivado: new Date('2026-09-01T12:00:00Z') },
    { id: 'cancelada', estado: 'cancelada', fechaCancelacion: new Date('2026-08-01T12:00:00Z') },
    { id: 'vigente', estado: 'archivada', fechaArchivado: new Date('2027-01-01T12:00:00Z') },
    { id: 'activa', estado: 'iniciada', fechaArchivado: new Date('2020-01-01Z') },
  ];
  const cliente = {
    query: jest.fn(async (sql: string) => ({ rows: sql.startsWith('SELECT') ? filas : [] })),
    release: jest.fn(),
  };
  const db = { connect: jest.fn(async () => cliente) } as unknown as Pick<Pool, 'connect'>;
  const mensajes = {
    listarParaRetencion: jest
      .fn()
      .mockResolvedValueOnce(filas.map((f) => f.id))
      .mockResolvedValue([]),
    retirarHistorial: jest.fn().mockResolvedValue(undefined),
  };
  const logger = { error: jest.fn() };
  return { filas, cliente, db, mensajes, logger, tarea: new RetencionChatActividad(db, mensajes, 6, logger, () => ahora) };
}
describe('CU16: limpieza física del historial', () => {
  it('retira solo archivadas y canceladas vencidas, bajo bloqueo compartido de actividad', async () => {
    const { tarea, mensajes, cliente } = preparar();
    await tarea.ejecutar();
    expect(mensajes.retirarHistorial.mock.calls.map(([id]) => id)).toEqual(['archivada', 'cancelada']);
    expect(cliente.query.mock.calls[1][0]).toContain('FOR SHARE');
    expect(cliente.query.mock.calls.at(-1)?.[0]).toBe('COMMIT');
    expect(cliente.release).toHaveBeenCalledWith(false);
  });
  it('registra una falla sin incluir contenido, libera conexión y reintenta en la siguiente pasada', async () => {
    const { tarea, mensajes, logger, cliente, filas } = preparar();
    mensajes.retirarHistorial.mockRejectedValueOnce(new Error('texto privado del driver'));
    await tarea.ejecutar();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('texto privado');
    expect(cliente.query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    mensajes.listarParaRetencion.mockResolvedValueOnce(filas.map((f) => f.id));
    await tarea.ejecutar();
    expect(mensajes.retirarHistorial).toHaveBeenCalledTimes(3);
  });
  it('evita ejecuciones superpuestas', async () => {
    const { tarea, mensajes } = preparar();
    await Promise.all([tarea.ejecutar(), tarea.ejecutar()]);
    expect(mensajes.listarParaRetencion).toHaveBeenCalledTimes(1);
  });
  it('continúa lotes posteriores para no dejar historiales vencidos detrás de chats activos', async () => {
    const { tarea, mensajes, cliente } = preparar();
    mensajes.listarParaRetencion.mockReset();
    const ids = Array.from({ length: 100 }, (_, i) => `chat-${String(i).padStart(3, '0')}`);
    mensajes.listarParaRetencion.mockResolvedValueOnce(ids).mockResolvedValueOnce(['ultimo']).mockResolvedValue([]);
    cliente.query.mockResolvedValue({ rows: [] });
    await tarea.ejecutar();
    expect(mensajes.listarParaRetencion.mock.calls).toEqual([[undefined], ['chat-099']]);
  });
});
