import type { Pool } from 'pg';
import { AccesoChatPostgres } from '../src/modulos/chat-actividad/acceso-chat.repositorio';

function preparar(organizador = 'ana', participante = true) {
  let existe = true;
  const cliente = {
    query: jest.fn(async (sql: string) => {
      if (sql.startsWith('SELECT estado'))
        return { rows: existe ? [{ estado: 'programada', nombre: 'Salida', organizador_id: organizador }] : [] };
      if (sql.startsWith('SELECT id FROM participacion')) return { rows: participante ? [{ id: 'participacion' }] : [] };
      return { rows: [] };
    }),
    release: jest.fn(),
  };
  const db = {
    connect: jest.fn(async () => cliente),
    query: jest.fn().mockResolvedValue({ rows: [{ id: 'ana' }, { id: 'bruno' }] }),
  };
  const repo = new AccesoChatPostgres(db as unknown as Pool);
  return {
    repo,
    cliente,
    db,
    sinActividad: () => {
      existe = false;
    },
  };
}
describe('CU16: acceso por participación vigente', () => {
  it('permite al organizador sin requerir una copia de membresía y mantiene el bloqueo hasta terminar la operación', async () => {
    const { repo, cliente } = preparar();
    const resultado = await repo.autorizar('actividad', 'ana', async (acceso) => {
      expect(cliente.query.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN', expect.stringContaining('FOR SHARE')]);
      return acceso.nombre;
    });
    expect(resultado).toBe('Salida');
    expect(cliente.query.mock.calls.at(-1)?.[0]).toBe('COMMIT');
    expect(cliente.release).toHaveBeenCalledWith(false);
  });
  it('autoriza solo participaciones vigentes y bloquea también la fila de participación', async () => {
    const { repo, cliente } = preparar();
    await repo.autorizar('actividad', 'bruno', async () => 'ok');
    expect(cliente.query.mock.calls[2][0]).toContain('fecha_salida IS NULL FOR SHARE');
  });
  it('una persona removida no ejecuta la operación del chat; revierte y libera la conexión', async () => {
    const { repo, cliente } = preparar('ana', false);
    const operacion = jest.fn();
    await expect(repo.autorizar('actividad', 'bruno', operacion)).rejects.toMatchObject({
      codigo: 'SIN_ACCESO_CHAT',
      estado: 403,
    });
    expect(operacion).not.toHaveBeenCalled();
    expect(cliente.query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    expect(cliente.release).toHaveBeenCalledWith(false);
  });
  it('actividad inexistente devuelve 404 antes de leer o escribir mensajes', async () => {
    const { repo, sinActividad } = preparar();
    sinActividad();
    const operacion = jest.fn();
    await expect(repo.autorizar('actividad', 'ana', operacion)).rejects.toMatchObject({ estado: 404 });
    expect(operacion).not.toHaveBeenCalled();
  });
  it('libera los bloqueos si falla Mongo y no transforma el fallo en éxito', async () => {
    const { repo, cliente } = preparar();
    await expect(
      repo.autorizar('actividad', 'ana', async () => {
        throw new Error('Mongo');
      }),
    ).rejects.toThrow('Mongo');
    expect(cliente.query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    expect(cliente.release).toHaveBeenCalledTimes(1);
  });
  it('los avisos consultan organizador y participantes actuales con cuenta activa', async () => {
    const { repo, db } = preparar();
    expect(await repo.destinatarios('actividad')).toEqual(['ana', 'bruno']);
    const [sql, parametros] = db.query.mock.calls[0] as unknown as [string, string[]];
    expect(sql).toContain("u.estado = 'activo'");
    expect(sql).toContain('p.fecha_salida IS NULL');
    expect(parametros).toEqual(['actividad']);
  });
});
