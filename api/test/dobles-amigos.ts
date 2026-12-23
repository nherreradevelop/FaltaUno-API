import { Amistad, type EstadoAmistad } from '../src/modulos/amigos/amistad.entidad';
import type {
  AmigoDeLaLista,
  AmigosRepositorio,
  Pagina,
  SolicitudDeLaLista,
  UsuarioDeLaLista,
} from '../src/modulos/amigos/amigos.repositorio';

/** Fila de la tabla amistad en memoria. */
export interface AmistadGuardada {
  id: string;
  solicitanteId: string;
  destinatarioId: string;
  estado: EstadoAmistad;
  fechaSolicitud: Date;
  fechaRespuesta: Date | null;
}

type Metodos =
  | 'buscarPorId'
  | 'buscarEntre'
  | 'bloquearPorId'
  | 'crearSolicitud'
  | 'aceptar'
  | 'eliminar'
  | 'eliminarAmistad'
  | 'listarAmigos'
  | 'listarRecibidas'
  | 'listarEnviadas'
  | 'contarRecibidas';

/** Reproduce en memoria AmigosRepositorio, incluido uk_amistad_par (un solo vínculo por par, RN2). */
export class AmigosEnMemoria implements Pick<AmigosRepositorio, Metodos> {
  private contador = 0;

  constructor(
    readonly guardadas: AmistadGuardada[] = [],
    /** Usuarios activos que muestran las listas, por id. */
    private readonly usuarios: Record<string, UsuarioDeLaLista> = {},
  ) {}

  async buscarEntre(usuarioA: string, usuarioB: string): Promise<Amistad | null> {
    const guardada = this.guardadas.find((a) => esElPar(a, usuarioA, usuarioB));
    return guardada ? aEntidad(guardada) : null;
  }

  async buscarPorId(id: string): Promise<Amistad | null> {
    const guardada = this.guardadas.find((a) => a.id === id);
    return guardada ? aEntidad(guardada) : null;
  }

  async bloquearPorId(id: string): Promise<Amistad | null> {
    const guardada = this.guardadas.find((a) => a.id === id);
    return guardada ? aEntidad(guardada) : null;
  }

  async crearSolicitud(solicitanteId: string, destinatarioId: string): Promise<Amistad | null> {
    if (this.guardadas.some((a) => esElPar(a, solicitanteId, destinatarioId))) {
      return null;
    }
    this.contador += 1;
    const guardada: AmistadGuardada = {
      id: `solicitud-${this.contador}`,
      solicitanteId,
      destinatarioId,
      estado: 'pendiente',
      fechaSolicitud: new Date(Date.UTC(2026, 11, 19, 12, this.contador)),
      fechaRespuesta: null,
    };
    this.guardadas.push(guardada);
    return aEntidad(guardada);
  }

  async aceptar(id: string, fechaRespuesta: Date): Promise<Amistad> {
    const guardada = this.obtener(id);
    guardada.estado = 'aceptada';
    guardada.fechaRespuesta = fechaRespuesta;
    return aEntidad(guardada);
  }

  async eliminar(id: string): Promise<void> {
    const indice = this.guardadas.findIndex((a) => a.id === id);
    if (indice >= 0) this.guardadas.splice(indice, 1);
  }

  async eliminarAmistad(usuarioA: string, usuarioB: string): Promise<boolean> {
    const indice = this.guardadas.findIndex((a) => esElPar(a, usuarioA, usuarioB) && a.estado === 'aceptada');
    if (indice < 0) return false;
    this.guardadas.splice(indice, 1);
    return true;
  }

  async listarAmigos(usuarioId: string, pagina: number, tamano: number): Promise<Pagina<AmigoDeLaLista>> {
    const amigos = this.guardadas
      .filter((a) => a.estado === 'aceptada' && (a.solicitanteId === usuarioId || a.destinatarioId === usuarioId))
      .map((a) => ({ otro: a.solicitanteId === usuarioId ? a.destinatarioId : a.solicitanteId, fecha: a.fechaRespuesta! }))
      .filter(({ otro }) => otro in this.usuarios)
      .map(({ otro, fecha }) => ({ usuario: this.usuarios[otro], amigosDesde: fecha }))
      .sort((x, y) => x.usuario.nombre.localeCompare(y.usuario.nombre));
    return paginar(amigos, pagina, tamano);
  }

  async listarRecibidas(usuarioId: string, pagina: number, tamano: number): Promise<Pagina<SolicitudDeLaLista>> {
    return paginar(
      this.pendientes((a) => a.destinatarioId === usuarioId, 'solicitanteId'),
      pagina,
      tamano,
    );
  }

  async listarEnviadas(usuarioId: string, pagina: number, tamano: number): Promise<Pagina<SolicitudDeLaLista>> {
    return paginar(
      this.pendientes((a) => a.solicitanteId === usuarioId, 'destinatarioId'),
      pagina,
      tamano,
    );
  }

  async contarRecibidas(usuarioId: string): Promise<number> {
    return this.pendientes((a) => a.destinatarioId === usuarioId, 'solicitanteId').length;
  }

  private pendientes(filtro: (a: AmistadGuardada) => boolean, otro: 'solicitanteId' | 'destinatarioId'): SolicitudDeLaLista[] {
    return this.guardadas
      .filter((a) => a.estado === 'pendiente' && filtro(a) && a[otro] in this.usuarios)
      .sort((x, y) => y.fechaSolicitud.getTime() - x.fechaSolicitud.getTime())
      .map((a) => ({ id: a.id, usuario: this.usuarios[a[otro]], fechaSolicitud: a.fechaSolicitud }));
  }

  private obtener(id: string): AmistadGuardada {
    const guardada = this.guardadas.find((a) => a.id === id);
    if (!guardada) throw new Error(`El doble no tiene la amistad ${id}`);
    return guardada;
  }
}

function esElPar(a: AmistadGuardada, usuarioA: string, usuarioB: string): boolean {
  return (
    (a.solicitanteId === usuarioA && a.destinatarioId === usuarioB) ||
    (a.solicitanteId === usuarioB && a.destinatarioId === usuarioA)
  );
}

function aEntidad(a: AmistadGuardada): Amistad {
  return new Amistad(a.id, a.solicitanteId, a.destinatarioId, a.estado, a.fechaSolicitud, a.fechaRespuesta);
}

function paginar<T>(elementos: T[], pagina: number, tamano: number): Pagina<T> {
  const desde = (pagina - 1) * tamano;
  return { elementos: elementos.slice(desde, desde + tamano), hayMas: elementos.length > desde + tamano };
}

export function crearAmistadGuardada(cambios: Partial<AmistadGuardada> = {}): AmistadGuardada {
  return {
    id: 'solicitud-existente',
    solicitanteId: 'usuario-1',
    destinatarioId: 'usuario-2',
    estado: 'pendiente',
    fechaSolicitud: new Date(Date.UTC(2026, 11, 1, 10)),
    fechaRespuesta: null,
    ...cambios,
  };
}
