import type { Ejecutor } from '../../infra/postgres';
import { Amistad, type EstadoAmistad } from './amistad.entidad';

/** CU06: el otro usuario de una amistad o solicitud, con lo que muestran las listas. */
export interface UsuarioDeLaLista {
  id: string;
  nombre: string;
  fotoUrl: string | null;
}

/** CU06 A3: un amigo de la lista. */
export interface AmigoDeLaLista {
  usuario: UsuarioDeLaLista;
  /** Desde cuándo son amigos (fecha en que se aceptó la solicitud). */
  amigosDesde: Date;
}

/** CU06 A1, A2 y A4: una solicitud pendiente, recibida o enviada. */
export interface SolicitudDeLaLista {
  id: string;
  /** El otro usuario: quien la envió (recibidas) o a quien se le envió (enviadas). */
  usuario: UsuarioDeLaLista;
  fechaSolicitud: Date;
}

export interface Pagina<T> {
  elementos: T[];
  hayMas: boolean;
}

interface FilaAmistad {
  id: string;
  solicitante_id: string;
  destinatario_id: string;
  estado: EstadoAmistad;
  fecha_solicitud: Date;
  fecha_respuesta: Date | null;
}

interface FilaConUsuario {
  id: string;
  usuario_id: string;
  nombre: string;
  foto_url: string | null;
  fecha: Date;
}

const COLUMNAS_AMISTAD = 'id, solicitante_id, destinatario_id, estado, fecha_solicitud, fecha_respuesta';

/** Código de PostgreSQL para una restricción UNIQUE violada. */
const VIOLACION_DE_UNICIDAD = '23505';

function aAmistad(fila: FilaAmistad): Amistad {
  return new Amistad(fila.id, fila.solicitante_id, fila.destinatario_id, fila.estado, fila.fecha_solicitud, fila.fecha_respuesta);
}

function aUsuarioDeLaLista(fila: FilaConUsuario): UsuarioDeLaLista {
  return { id: fila.usuario_id, nombre: fila.nombre, fotoUrl: fila.foto_url };
}

/** Se pide una fila de más para saber si hay otra página sin contar todas. */
function aPagina<Fila, T>(filas: Fila[], tamano: number, convertir: (fila: Fila) => T): Pagina<T> {
  const hayMas = filas.length > tamano;
  return { elementos: filas.slice(0, tamano).map(convertir), hayMas };
}

/** Acceso a la tabla amistad (CU06). */
export class AmigosRepositorio {
  constructor(private readonly db: Ejecutor) {}

  /**
   * CU06 FP paso 3 y CU04 v2: el vínculo entre dos usuarios, sin importar quién envió la solicitud.
   * Las expresiones LEAST/GREATEST son las mismas del índice uk_amistad_par, así la búsqueda lo usa.
   */
  async buscarEntre(usuarioA: string, usuarioB: string): Promise<Amistad | null> {
    const resultado = await this.db.query<FilaAmistad>(
      `SELECT ${COLUMNAS_AMISTAD}
       FROM amistad
       WHERE LEAST(solicitante_id, destinatario_id) = LEAST($1::uuid, $2::uuid)
         AND GREATEST(solicitante_id, destinatario_id) = GREATEST($1::uuid, $2::uuid)`,
      [usuarioA, usuarioB],
    );
    return resultado.rows[0] ? aAmistad(resultado.rows[0]) : null;
  }

  /** CU06 FP paso 5 (v3): la solicitud tal como está ahora, sin bloquearla. Se usa fuera de transacciones. */
  async buscarPorId(id: string): Promise<Amistad | null> {
    const resultado = await this.db.query<FilaAmistad>(`SELECT ${COLUMNAS_AMISTAD} FROM amistad WHERE id = $1`, [id]);
    return resultado.rows[0] ? aAmistad(resultado.rows[0]) : null;
  }

  /**
   * CU06 A1, A2 y A4 (RNF-14): la solicitud bloqueada hasta el fin de la transacción, para que aceptar,
   * rechazar y cancelar no se pisen si ocurren a la vez. Solo usar dentro de una transacción.
   */
  async bloquearPorId(id: string): Promise<Amistad | null> {
    const resultado = await this.db.query<FilaAmistad>(`SELECT ${COLUMNAS_AMISTAD} FROM amistad WHERE id = $1 FOR UPDATE`, [id]);
    return resultado.rows[0] ? aAmistad(resultado.rows[0]) : null;
  }

  /**
   * CU06 FP paso 4: registra la solicitud como pendiente.
   * Devuelve null si ya hay un vínculo entre los dos (RN2): lo asegura uk_amistad_par aunque dos solicitudes lleguen a la vez.
   */
  async crearSolicitud(solicitanteId: string, destinatarioId: string): Promise<Amistad | null> {
    try {
      const resultado = await this.db.query<FilaAmistad>(
        `INSERT INTO amistad (solicitante_id, destinatario_id) VALUES ($1, $2) RETURNING ${COLUMNAS_AMISTAD}`,
        [solicitanteId, destinatarioId],
      );
      return aAmistad(resultado.rows[0]);
    } catch (error) {
      if ((error as { code?: string }).code === VIOLACION_DE_UNICIDAD) {
        return null;
      }
      throw error;
    }
  }

  /** CU06 A1 pasos 3 a 5: con una sola fila, pasarla a aceptada la saca de pendientes y deja a los dos como amigos (RN3). */
  async aceptar(id: string, fechaRespuesta: Date): Promise<Amistad> {
    const resultado = await this.db.query<FilaAmistad>(
      `UPDATE amistad SET estado = 'aceptada', fecha_respuesta = $2 WHERE id = $1 RETURNING ${COLUMNAS_AMISTAD}`,
      [id, fechaRespuesta],
    );
    return aAmistad(resultado.rows[0]);
  }

  /** CU06 A2 y A4: borra la solicitud. Sin fila, nada impide una nueva solicitud más adelante (RN4). */
  async eliminar(id: string): Promise<void> {
    await this.db.query('DELETE FROM amistad WHERE id = $1', [id]);
  }

  /**
   * CU06 A3 paso 5: borra la amistad entre los dos en una sola sentencia (no hace falta transacción).
   * Devuelve false si ya no eran amigos.
   */
  async eliminarAmistad(usuarioA: string, usuarioB: string): Promise<boolean> {
    const resultado = await this.db.query(
      `DELETE FROM amistad
       WHERE LEAST(solicitante_id, destinatario_id) = LEAST($1::uuid, $2::uuid)
         AND GREATEST(solicitante_id, destinatario_id) = GREATEST($1::uuid, $2::uuid)
         AND estado = 'aceptada'`,
      [usuarioA, usuarioB],
    );
    return (resultado.rowCount ?? 0) > 0;
  }

  /**
   * CU06 A3 paso 1: amigos del usuario, ordenados por nombre, en una sola consulta con el otro usuario (sin N+1).
   * Solo cuentas activas: las que están cerrando (CU33) no se muestran. Usa ix_amistad_solicitante e ix_amistad_destinatario.
   */
  async listarAmigos(usuarioId: string, pagina: number, tamano: number): Promise<Pagina<AmigoDeLaLista>> {
    const resultado = await this.db.query<FilaConUsuario>(
      `SELECT a.id, u.id AS usuario_id, u.nombre, u.foto_url, a.fecha_respuesta AS fecha
       FROM amistad a
       JOIN usuario u ON u.id = CASE WHEN a.solicitante_id = $1 THEN a.destinatario_id ELSE a.solicitante_id END
       WHERE (a.solicitante_id = $1 OR a.destinatario_id = $1)
         AND a.estado = 'aceptada'
         AND u.estado = 'activo'
       ORDER BY u.nombre, u.id
       LIMIT $2 OFFSET $3`,
      [usuarioId, tamano + 1, (pagina - 1) * tamano],
    );
    return aPagina(resultado.rows, tamano, (fila) => ({ usuario: aUsuarioDeLaLista(fila), amigosDesde: fila.fecha }));
  }

  /** CU06 A1 y A2 paso 1: solicitudes pendientes que recibió el usuario, de la más nueva a la más vieja. */
  async listarRecibidas(usuarioId: string, pagina: number, tamano: number): Promise<Pagina<SolicitudDeLaLista>> {
    const resultado = await this.db.query<FilaConUsuario>(
      `SELECT a.id, u.id AS usuario_id, u.nombre, u.foto_url, a.fecha_solicitud AS fecha
       FROM amistad a
       JOIN usuario u ON u.id = a.solicitante_id
       WHERE a.destinatario_id = $1 AND a.estado = 'pendiente' AND u.estado = 'activo'
       ORDER BY a.fecha_solicitud DESC, a.id
       LIMIT $2 OFFSET $3`,
      [usuarioId, tamano + 1, (pagina - 1) * tamano],
    );
    return aPagina(resultado.rows, tamano, aSolicitudDeLaLista);
  }

  /** CU06 A4 paso 1: solicitudes pendientes que envió el usuario, de la más nueva a la más vieja. */
  async listarEnviadas(usuarioId: string, pagina: number, tamano: number): Promise<Pagina<SolicitudDeLaLista>> {
    const resultado = await this.db.query<FilaConUsuario>(
      `SELECT a.id, u.id AS usuario_id, u.nombre, u.foto_url, a.fecha_solicitud AS fecha
       FROM amistad a
       JOIN usuario u ON u.id = a.destinatario_id
       WHERE a.solicitante_id = $1 AND a.estado = 'pendiente' AND u.estado = 'activo'
       ORDER BY a.fecha_solicitud DESC, a.id
       LIMIT $2 OFFSET $3`,
      [usuarioId, tamano + 1, (pagina - 1) * tamano],
    );
    return aPagina(resultado.rows, tamano, aSolicitudDeLaLista);
  }

  /** CU39 RN5 (indicador de Amigos): cantidad de solicitudes pendientes recibidas, con el mismo criterio que la lista. */
  async contarRecibidas(usuarioId: string): Promise<number> {
    // pg devuelve COUNT (bigint) como texto
    const resultado = await this.db.query<{ cantidad: string }>(
      `SELECT count(*) AS cantidad
       FROM amistad a
       JOIN usuario u ON u.id = a.solicitante_id
       WHERE a.destinatario_id = $1 AND a.estado = 'pendiente' AND u.estado = 'activo'`,
      [usuarioId],
    );
    return Number(resultado.rows[0]?.cantidad ?? 0);
  }
}

function aSolicitudDeLaLista(fila: FilaConUsuario): SolicitudDeLaLista {
  return { id: fila.id, usuario: aUsuarioDeLaLista(fila), fechaSolicitud: fila.fecha };
}
