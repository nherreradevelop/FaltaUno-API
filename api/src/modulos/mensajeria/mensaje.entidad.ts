/** CU07: mensaje inmutable; la lectura pertenece a la conversación, no modifica el texto. */
export class Mensaje {
  constructor(
    readonly id: string,
    readonly conversacionId: string,
    readonly emisorId: string,
    readonly destinatarioId: string,
    readonly contenido: string,
    readonly secuencia: number,
    readonly enviadoEn: Date,
    readonly venceEn: Date,
    readonly idEnvioCliente: string,
  ) {}
}

/** Seis meses calendario, conservando la hora UTC y ajustando al último día del mes de destino. */
export function vencimientoMensaje(envio: Date): Date {
  const fin = new Date(envio);
  const dia = fin.getUTCDate();
  fin.setUTCDate(1);
  fin.setUTCMonth(fin.getUTCMonth() + 6);
  const ultimoDia = new Date(Date.UTC(fin.getUTCFullYear(), fin.getUTCMonth() + 1, 0)).getUTCDate();
  fin.setUTCDate(Math.min(dia, ultimoDia));
  return fin;
}
