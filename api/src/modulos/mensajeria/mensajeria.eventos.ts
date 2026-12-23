export type EventoMensajeria =
  | {
      tipo: 'mensajeEnviado';
      conversacionId: string;
      mensajeId: string;
      emisorId: string;
      destinatarioId: string;
      enviadoEn: string;
    }
  | { tipo: 'lecturaActualizada'; conversacionId: string; usuarioId: string }
  | { tipo: 'conversacionAnonimizada'; conversacionId: string; usuarioId: string };
