export type EstadoAmistad = 'pendiente' | 'aceptada';

/**
 * CU04 v2: cómo ve la relación el usuario que mira el perfil de otro.
 * Se calcula con la fila de amistad entre los dos; no se guarda.
 */
export type RelacionDeAmistad = 'ninguna' | 'solicitudEnviada' | 'solicitudRecibida' | 'amigos';

/**
 * CU06: vínculo entre dos usuarios (tabla amistad). Mientras está pendiente es una solicitud;
 * al aceptarse queda como amistad (RN3: una sola fila sirve para los dos, la relación es bidireccional).
 * Al rechazar, cancelar o eliminar la fila se borra, así se puede volver a enviar una solicitud (RN4).
 */
export class Amistad {
  constructor(
    readonly id: string,
    readonly solicitanteId: string,
    readonly destinatarioId: string,
    readonly estado: EstadoAmistad,
    readonly fechaSolicitud: Date,
    readonly fechaRespuesta: Date | null,
  ) {}

  estaPendiente(): boolean {
    return this.estado === 'pendiente';
  }

  sonAmigos(): boolean {
    return this.estado === 'aceptada';
  }

  esSolicitante(usuarioId: string): boolean {
    return this.solicitanteId === usuarioId;
  }

  esDestinatario(usuarioId: string): boolean {
    return this.destinatarioId === usuarioId;
  }

  /** A1 y A2: solo el destinatario responde una solicitud, y solo mientras está pendiente. */
  puedeResponder(usuarioId: string): boolean {
    return this.estaPendiente() && this.esDestinatario(usuarioId);
  }

  /** A4: solo quien la envió la cancela, y solo mientras nadie la respondió. */
  puedeCancelar(usuarioId: string): boolean {
    return this.estaPendiente() && this.esSolicitante(usuarioId);
  }

  /** CU04 v2: la relación vista desde usuarioId (que tiene que ser uno de los dos). */
  relacionPara(usuarioId: string): RelacionDeAmistad {
    if (this.sonAmigos()) return 'amigos';
    if (this.esSolicitante(usuarioId)) return 'solicitudEnviada';
    return 'solicitudRecibida';
  }
}
