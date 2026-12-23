import type { SilencioDto } from './actividades.dto';
import type { ActividadesRepositorio } from './actividades.repositorio';
import { actividadNoDisponible } from './actividades.servicio';

/** Solo los métodos que usa este servicio: permite probarlo con dobles en memoria. */
export interface DependenciasSilencio {
  actividades: Pick<ActividadesRepositorio, 'buscarDetalle' | 'cambiarSilencio'>;
}

/** CU20 – Silenciar actividad (FP) y reactivar sus notificaciones (A1). */
export class SilenciarActividadServicio {
  constructor(private readonly dependencias: DependenciasSilencio) {}

  /**
   * FP pasos 4 y 5, A1 pasos 2 y 3. La sesión ya la validó requiereSesion (E1).
   * Solo cambia la preferencia del usuario de la sesión (RN1, RN7), sin tocar su participación (RN4).
   */
  async cambiarSilencio(usuarioId: string, actividadId: string, silenciada: boolean): Promise<SilencioDto> {
    const { actividades } = this.dependencias;
    const detalle = await actividades.buscarDetalle(actividadId, usuarioId);
    if (detalle === null) {
      throw actividadNoDisponible(); // E2
    }

    // E2: cancelada, archivada o sin participar. Responde igual que una inexistente para no revelar nada (RNF-12).
    const rol = detalle.actividad.rolDe(usuarioId, detalle.participaElUsuario);
    if (!detalle.actividad.permiteSilenciar(rol)) {
      throw actividadNoDisponible();
    }

    // E2: dejó de participar entre la consulta y el guardado
    const seGuardo = await actividades.cambiarSilencio(actividadId, usuarioId, silenciada);
    if (!seGuardo) {
      throw actividadNoDisponible();
    }
    return { silenciada };
  }
}
