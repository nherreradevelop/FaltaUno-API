import type { Ejecutor } from '../../infra/postgres';
import type { Logger } from '../../infra/logger';

/** Modelo que usa el workflow P (Open-Meteo best_match). Debe coincidir con 'modelo' de informe_pronostico. */
export const MODELO_PRONOSTICO = 'open-meteo-best_match';

export interface ActividadParaPronostico {
  /** Si viene, el pronóstico se enlaza a la actividad (actividad.informe_pronostico_id). */
  actividadId?: string;
  deporteId: number;
  deporteNombre: string;
  lat: number;
  lng: number;
  /** ISO 8601 con offset, por ejemplo 2026-12-10T08:00:00-03:00 */
  fechaHoraInicio: string;
}

export interface PronosticoDto {
  /** 'base' si ya estaba en informe_pronostico; 'n8n' si lo generó o actualizó el workflow. */
  origen: 'base' | 'n8n';
  resumen: string | null;
  datosAmbientales: unknown;
}

/** Respuesta de GET /api/actividades/:id/pronostico: 'pendiente' mientras n8n no terminó. */
export type EstadoPronostico = ({ estado: 'listo' } & PronosticoDto) | { estado: 'pendiente' };

export interface DependenciasPronostico {
  db: Ejecutor;
  fetch: typeof fetch;
  /** Webhook del workflow B en n8n. Vacío = pronóstico desactivado. */
  urlWebhook: string;
  timeoutMs: number;
  logger: Pick<Logger, 'error'>;
}

/** Grilla de 0.25° del modelo, con aritmética entera (mismo criterio que el workflow). */
export function celdaDeGrilla(valor: number): number {
  return Math.round(valor * 4) / 4;
}

/** Fecha (YYYY-MM-DD) y franja (manana | tarde | noche) en hora local de Montevideo. */
export function fechaYFranjaLocal(fechaHoraInicio: string): { fecha: string; franja: 'manana' | 'tarde' | 'noche' } {
  const instante = new Date(fechaHoraInicio);
  if (Number.isNaN(instante.getTime())) throw new Error(`fechaHoraInicio inválida: ${fechaHoraInicio}`);
  const zona = 'America/Montevideo';
  const fecha = new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    instante,
  );
  const hora = Number(new Intl.DateTimeFormat('en-GB', { timeZone: zona, hour: '2-digit', hourCycle: 'h23' }).format(instante));
  const franja = hora < 12 ? 'manana' : hora < 19 ? 'tarde' : 'noche';
  return { fecha, franja };
}

/**
 * Pronóstico de una actividad (CU15).
 * - `encolar`: se llama después de crear la actividad y NO se espera. Busca en informe_pronostico y, si no existe,
 *   llama al webhook de n8n (action=create). Nunca lanza: los errores quedan en el log.
 * - `obtenerParaActividad`: lectura pura de informe_pronostico para GET /actividades/:id/pronostico. No llama a n8n.
 */
export class PronosticoServicio {
  constructor(private readonly dependencias: DependenciasPronostico) {}

  get activo(): boolean {
    return this.dependencias.urlWebhook.length > 0;
  }

  encolar(actividad: ActividadParaPronostico): void {
    if (!this.activo) return;
    void this.obtenerOCrear(actividad);
  }

  async obtenerOCrear(actividad: ActividadParaPronostico): Promise<PronosticoDto | null> {
    if (!this.activo) return null;
    try {
      const guardado = await this.buscarEnBase(actividad);
      if (guardado) {
        await this.enlazar(actividad, guardado.id);
        return guardado.dto;
      }
      const nuevo = await this.pedirAlWebhook(actividad);
      await this.enlazar(actividad, nuevo.id);
      return nuevo.dto;
    } catch (error) {
      this.dependencias.logger.error(
        { err: error, deporteId: actividad.deporteId },
        'No se pudo obtener el pronóstico de la actividad',
      );
      return null;
    }
  }

  /** GET /actividades/:id/pronostico: lee la actividad y busca su pronóstico en la base, sin llamar a n8n. */
  async obtenerParaActividad(actividadId: string): Promise<EstadoPronostico | null> {
    const filas = await this.dependencias.db.query<{
      deporte_id: number;
      destino_lat: number;
      destino_lng: number;
      fecha_hora_inicio: Date;
    }>(
      `SELECT deporte_id, destino_lat::float8 AS destino_lat, destino_lng::float8 AS destino_lng, fecha_hora_inicio
         FROM actividad WHERE id = $1`,
      [actividadId],
    );
    const actividad = filas.rows[0];
    if (!actividad) return null;
    const guardado = await this.buscarEnBase({
      deporteId: actividad.deporte_id,
      deporteNombre: '',
      lat: actividad.destino_lat,
      lng: actividad.destino_lng,
      fechaHoraInicio: new Date(actividad.fecha_hora_inicio).toISOString(),
    });
    return guardado ? { estado: 'listo', ...guardado.dto } : { estado: 'pendiente' };
  }

  /**
   * CU15: si la actividad quedó sin enlace (n8n tardó más que el tope y la API dejó de esperar la respuesta),
   * busca su informe en la base y lo enlaza. No llama a n8n y nunca lanza: el detalle se muestra igual.
   * Devuelve true si guardó el enlace.
   */
  async enlazarDesdeBase(actividad: ActividadParaPronostico): Promise<boolean> {
    if (!actividad.actividadId) return false;
    try {
      const guardado = await this.buscarEnBase(actividad);
      if (!guardado) return false;
      return await this.enlazar(actividad, guardado.id);
    } catch (error) {
      this.dependencias.logger.error(
        { err: error, actividadId: actividad.actividadId },
        'No se pudo buscar el pronóstico guardado de la actividad',
      );
      return false;
    }
  }

  /**
   * Guarda el enlace actividad -> informe. Si falla, no tira abajo el pronóstico: queda en el log.
   * Devuelve true si el enlace quedó guardado.
   */
  private async enlazar(actividad: ActividadParaPronostico, informeId: string | null): Promise<boolean> {
    if (!actividad.actividadId || !informeId) return false;
    try {
      await this.dependencias.db.query(
        'UPDATE actividad SET informe_pronostico_id = $1 WHERE id = $2 AND informe_pronostico_id IS DISTINCT FROM $1',
        [informeId, actividad.actividadId],
      );
      return true;
    } catch (error) {
      this.dependencias.logger.error(
        { err: error, actividadId: actividad.actividadId },
        'No se pudo enlazar el pronóstico a la actividad',
      );
      return false;
    }
  }

  private async buscarEnBase(actividad: ActividadParaPronostico): Promise<{ id: string; dto: PronosticoDto } | null> {
    const { fecha, franja } = fechaYFranjaLocal(actividad.fechaHoraInicio);
    const existente = await this.dependencias.db.query<{ id: string; resumen: string | null; datos_ambientales: unknown }>(
      `SELECT id, resumen, datos_ambientales
         FROM informe_pronostico
        WHERE modelo = $1 AND zona_lat = $2 AND zona_lng = $3 AND fecha = $4 AND franja = $5 AND deporte_id = $6
        LIMIT 1`,
      [MODELO_PRONOSTICO, celdaDeGrilla(actividad.lat), celdaDeGrilla(actividad.lng), fecha, franja, actividad.deporteId],
    );
    const fila = existente.rows[0];
    return fila
      ? { id: fila.id, dto: { origen: 'base', resumen: fila.resumen, datosAmbientales: fila.datos_ambientales } }
      : null;
  }

  private async pedirAlWebhook(actividad: ActividadParaPronostico): Promise<{ id: string | null; dto: PronosticoDto }> {
    const respuesta = await this.dependencias.fetch(this.dependencias.urlWebhook, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'create',
        deporte: actividad.deporteNombre,
        latitud: actividad.lat,
        longitud: actividad.lng,
        fechaHoraInicio: actividad.fechaHoraInicio,
      }),
      signal: AbortSignal.timeout(this.dependencias.timeoutMs),
    });
    if (!respuesta.ok) throw new Error(`n8n respondió ${respuesta.status}`);

    const cuerpo: unknown = await respuesta.json();
    const fila = (Array.isArray(cuerpo) ? cuerpo[0] : cuerpo) as Record<string, unknown> | undefined;
    if (!fila || typeof fila !== 'object') throw new Error('n8n no devolvió una fila de informe');
    return {
      id: typeof fila.id === 'string' ? fila.id : null,
      dto: {
        origen: 'n8n',
        resumen: typeof fila.resumen === 'string' ? fila.resumen : null,
        datosAmbientales: fila.datos_ambientales ?? null,
      },
    };
  }
}
