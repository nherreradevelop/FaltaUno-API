import type { Ejecutor } from '../../infra/postgres';
import type { RelacionDeAmistad } from '../amigos/amistad.entidad';
import { Usuario, type ProveedorAuth } from './usuario.entidad';

interface FilaUsuario {
  id: string;
  nombre: string;
  email: string;
  foto_url: string | null;
  biografia: string | null;
  proveedor_auth: ProveedorAuth;
  proveedor_id: string | null;
  verificado: boolean;
  password_hash: string | null;
  intentos_fallidos: number;
  bloqueado_hasta: Date | null;
}

const COLUMNAS_USUARIO = `id, nombre, email, foto_url, biografia, proveedor_auth, proveedor_id, verificado,
  password_hash, intentos_fallidos, bloqueado_hasta`;

/** CU30 FP paso 7: lo que se muestra de cada usuario encontrado. */
export interface UsuarioEncontrado {
  id: string;
  nombre: string;
  fotoUrl: string | null;
  deportes: { id: number; nombre: string }[];
  valoracionPromedio: number | null;
  relacion: RelacionDeAmistad;
}

export interface PaginaDeUsuariosEncontrados {
  usuarios: UsuarioEncontrado[];
  hayMas: boolean;
}

export interface BusquedaDeUsuarios {
  /** Quien busca: no aparece en los resultados (RN3) y la relación se calcula desde él. */
  usuarioId: string;
  texto: string;
  /** A1: ids de deportes; vacío = sin filtro. */
  deportes: number[];
  pagina: number;
  tamano: number;
}

interface FilaUsuarioEncontrado {
  id: string;
  nombre: string;
  foto_url: string | null;
  deportes: { id: number; nombre: string }[];
  valoracion_promedio: string | null;
  relacion: RelacionDeAmistad;
}

function aUsuarioEncontrado(fila: FilaUsuarioEncontrado): UsuarioEncontrado {
  return {
    id: fila.id,
    nombre: fila.nombre,
    fotoUrl: fila.foto_url,
    deportes: fila.deportes,
    valoracionPromedio: fila.valoracion_promedio === null ? null : Number(fila.valoracion_promedio),
    relacion: fila.relacion,
  };
}

/**
 * CU30 FP paso 6, A1, RN1 a RN5 en una sola consulta (sin N+1).
 * 1. "termino": el texto normalizado (RN1) y su versión escapada para LIKE (un % o _ escrito se busca literal).
 * 2. "encontrados": candidatos activos y verificados (RN4), sin quien busca (RN3), cuyo nombre contiene el texto,
 *    filtrados por deporte (A1), ordenados por coincidencia (RN5) y recortados a la página (+1 para saber si hay más).
 * 3. Solo para esa página: deportes activos, promedio de valoraciones y relación de amistad con quien busca.
 */
const CONSULTA_BUSQUEDA = `
  WITH termino AS (
    SELECT f_normalizar($2) AS texto,
           replace(replace(replace(f_normalizar($2), '\\', '\\\\'), '%', '\\%'), '_', '\\_') AS patron
  ),
  encontrados AS (
    SELECT u.id, u.nombre, u.foto_url,
           CASE
             WHEN f_normalizar(u.nombre) = t.texto THEN 0
             WHEN f_normalizar(u.nombre) LIKE t.patron || '%' THEN 1
             WHEN f_normalizar(u.nombre) LIKE '% ' || t.patron || '%' THEN 2
             ELSE 3
           END AS coincidencia,
           f_normalizar(u.nombre) AS nombre_normalizado
    FROM usuario u
    CROSS JOIN termino t
    WHERE u.estado = 'activo'
      AND u.verificado
      AND u.id <> $1
      AND f_normalizar(u.nombre) LIKE '%' || t.patron || '%'
      AND (
        cardinality($3::int[]) = 0
        OR EXISTS (
          SELECT 1
          FROM usuario_deporte ud
          JOIN deporte d ON d.id = ud.deporte_id
          WHERE ud.usuario_id = u.id AND d.activo AND ud.deporte_id = ANY ($3::int[])
        )
      )
    ORDER BY coincidencia, nombre_normalizado, u.id
    LIMIT $4 OFFSET $5
  )
  SELECT e.id, e.nombre, e.foto_url,
         COALESCE(
           (SELECT json_agg(json_build_object('id', d.id, 'nombre', d.nombre) ORDER BY d.nombre)
            FROM usuario_deporte ud
            JOIN deporte d ON d.id = ud.deporte_id
            WHERE ud.usuario_id = e.id AND d.activo),
           '[]'::json
         ) AS deportes,
         (SELECT ROUND(AVG(v.puntaje), 2) FROM valoracion v WHERE v.evaluado_id = e.id) AS valoracion_promedio,
         CASE
           WHEN a.id IS NULL THEN 'ninguna'
           WHEN a.estado = 'aceptada' THEN 'amigos'
           WHEN a.solicitante_id = $1 THEN 'solicitudEnviada'
           ELSE 'solicitudRecibida'
         END AS relacion
  FROM encontrados e
  LEFT JOIN amistad a
    ON LEAST(a.solicitante_id, a.destinatario_id) = LEAST($1::uuid, e.id)
   AND GREATEST(a.solicitante_id, a.destinatario_id) = GREATEST($1::uuid, e.id)
  ORDER BY e.coincidencia, e.nombre_normalizado, e.id`;

function aUsuario(fila: FilaUsuario): Usuario {
  return new Usuario(
    fila.id,
    fila.nombre,
    fila.email,
    fila.foto_url,
    fila.biografia,
    fila.proveedor_auth,
    fila.proveedor_id,
    fila.verificado,
    fila.password_hash,
    fila.intentos_fallidos,
    fila.bloqueado_hasta,
  );
}

/** Acceso a la tabla usuario. Solo considera cuentas activas: las de cierre pendiente (CU33) no existen para el login. */
export class UsuariosRepositorio {
  constructor(private readonly db: Ejecutor) {}

  /** Usa el índice uk_usuario_email (lower(email)). */
  async buscarPorEmail(email: string): Promise<Usuario | null> {
    const resultado = await this.db.query<FilaUsuario>(
      `SELECT ${COLUMNAS_USUARIO} FROM usuario WHERE lower(email) = lower($1) AND estado = 'activo'`,
      [email],
    );
    const fila = resultado.rows[0];
    return fila ? aUsuario(fila) : null;
  }

  /** CU30 FP paso 6 y A1: una página de usuarios cuyo nombre contiene el texto (ver CONSULTA_BUSQUEDA). */
  async buscarPorNombre(busqueda: BusquedaDeUsuarios): Promise<PaginaDeUsuariosEncontrados> {
    const desde = (busqueda.pagina - 1) * busqueda.tamano;
    const resultado = await this.db.query<FilaUsuarioEncontrado>(CONSULTA_BUSQUEDA, [
      busqueda.usuarioId,
      busqueda.texto,
      busqueda.deportes,
      busqueda.tamano + 1,
      desde,
    ]);
    const hayMas = resultado.rows.length > busqueda.tamano;
    return { usuarios: resultado.rows.slice(0, busqueda.tamano).map(aUsuarioEncontrado), hayMas };
  }

  async buscarPorId(id: string): Promise<Usuario | null> {
    const resultado = await this.db.query<FilaUsuario>(
      `SELECT ${COLUMNAS_USUARIO} FROM usuario WHERE id = $1 AND estado = 'activo'`,
      [id],
    );
    const fila = resultado.rows[0];
    return fila ? aUsuario(fila) : null;
  }

  /**
   * CU01 RN3: suma un intento fallido y, al llegar al máximo, bloquea la cuenta y reinicia el contador.
   * Es una sola sentencia para que dos intentos simultáneos no pisen el contador.
   * Devuelve hasta cuándo quedó bloqueada, o null si no se bloqueó.
   */
  async registrarIntentoFallido(id: string, maximoIntentos: number, minutosDeBloqueo: number): Promise<Date | null> {
    const resultado = await this.db.query<{ bloqueado_hasta: Date | null }>(
      `UPDATE usuario SET
         intentos_fallidos = CASE WHEN intentos_fallidos + 1 >= $2 THEN 0 ELSE intentos_fallidos + 1 END,
         bloqueado_hasta   = CASE WHEN intentos_fallidos + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE bloqueado_hasta END
       WHERE id = $1
       RETURNING bloqueado_hasta`,
      [id, maximoIntentos, minutosDeBloqueo],
    );
    const bloqueadoHasta = resultado.rows[0]?.bloqueado_hasta ?? null;
    const quedoBloqueado = bloqueadoHasta !== null && bloqueadoHasta > new Date();
    return quedoBloqueado ? bloqueadoHasta : null;
  }

  /** CU01 RN3: los intentos son consecutivos; un ingreso correcto los reinicia. */
  async reiniciarIntentosFallidos(id: string): Promise<void> {
    await this.db.query(`UPDATE usuario SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = $1`, [id]);
  }

  /**
   * CU01 RN6: vincula Google a una cuenta pendiente de verificación: la marca verificada y anula su contraseña.
   * La condición verificado = FALSE hace que la operación sea atómica sin transacción.
   * Devuelve true si la cuenta se modificó.
   */
  async verificarYVincularProveedor(id: string, proveedorId: string): Promise<boolean> {
    const resultado = await this.db.query(
      `UPDATE usuario SET verificado = TRUE, password_hash = NULL, proveedor_id = $2
       WHERE id = $1 AND verificado = FALSE`,
      [id, proveedorId],
    );
    return resultado.rowCount === 1;
  }

  /** CU01 RN5: guarda el identificador del proveedor en una cuenta ya verificada. */
  async guardarProveedorId(id: string, proveedorId: string): Promise<void> {
    await this.db.query(`UPDATE usuario SET proveedor_id = $2 WHERE id = $1`, [id, proveedorId]);
  }
}
