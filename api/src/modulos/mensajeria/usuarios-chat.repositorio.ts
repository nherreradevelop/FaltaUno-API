import type { Ejecutor } from '../../infra/postgres';

export interface UsuarioChat {
  id: string;
  nombre: string;
  fotoUrl: string | null;
}

/** CU07: identidad pública por lote. Las cuentas cerradas o en cierre nunca son destinatarios activos. */
export class UsuariosChatRepositorio {
  constructor(private readonly db: Ejecutor) {}

  async buscar(ids: string[]): Promise<UsuarioChat[]> {
    const validos = ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    if (!validos.length) return [];
    const resultado = await this.db.query<UsuarioChat>(
      'SELECT id, nombre, foto_url AS "fotoUrl" FROM usuario WHERE id = ANY($1::uuid[]) AND estado = \'activo\'',
      [validos],
    );
    return resultado.rows;
  }
}
