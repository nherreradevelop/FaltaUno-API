import type { Logger } from '../../infra/logger';
import type { EstadosActividadesServicio } from './estados-actividades.servicio';

/** CU41 RN1: la tarea de inicio corre cada 10 minutos. */
export const MINUTOS_ENTRE_INICIOS = 10;
/** CU41 RN1: la tarea de archivado corre una vez por día, al final del día, en hora de Uruguay. */
export const HORA_DE_ARCHIVADO = { hora: 23, minuto: 55 };
export const ZONA_HORARIA = 'America/Montevideo';

const MILISEGUNDOS_POR_MINUTO = 60 * 1000;

type Tareas = Pick<EstadosActividadesServicio, 'iniciarActividades' | 'archivarActividades'>;

/**
 * CU41 RN1: programa las dos tareas al arrancar la API y devuelve la función que las detiene.
 * La de inicio también corre al arrancar, para procesar lo que quedó pendiente mientras la API estuvo apagada (ER3, RN5).
 * La de archivado espera a las 23:55: si la API estaba apagada a esa hora, lo pendiente se archiva al día siguiente (ER3).
 */
export function iniciarTareasDeEstado(
  tareas: Tareas,
  logger: Pick<Logger, 'warn' | 'error'>,
  reloj: () => Date = () => new Date(),
): () => void {
  const iniciar = sinSuperposicion('inicio', () => tareas.iniciarActividades(), logger);
  const archivar = sinSuperposicion('archivado', () => tareas.archivarActividades(), logger);

  const temporizadorDeInicio = setInterval(() => void iniciar(), MINUTOS_ENTRE_INICIOS * MILISEGUNDOS_POR_MINUTO);
  temporizadorDeInicio.unref();
  void iniciar();

  let temporizadorDeArchivado: NodeJS.Timeout | undefined;
  const programarArchivado = () => {
    const ahora = reloj();
    const espera = proximoArchivado(ahora).getTime() - ahora.getTime();
    temporizadorDeArchivado = setTimeout(() => {
      void archivar().finally(programarArchivado);
    }, espera);
    temporizadorDeArchivado.unref();
  };
  programarArchivado();

  return () => {
    clearInterval(temporizadorDeInicio);
    clearTimeout(temporizadorDeArchivado);
  };
}

/**
 * CU41 E2: dentro del mismo proceso, una ejecución no empieza si la anterior de la misma tarea no terminó.
 * Entre procesos distintos (por ejemplo, dos APIs contra la misma base) lo resuelve el UPDATE condicional del repositorio.
 * Si la ejecución entera falla (por ejemplo, la base no responde), se registra y se reintenta en la próxima (ER3).
 */
function sinSuperposicion(
  tarea: 'inicio' | 'archivado',
  ejecutar: () => Promise<unknown>,
  logger: Pick<Logger, 'warn' | 'error'>,
): () => Promise<void> {
  let ejecutando = false;
  return async () => {
    if (ejecutando) {
      logger.warn({ evento: `cu41_${tarea}_superpuesta` }, 'La ejecución anterior de la tarea todavía no terminó');
      return;
    }
    ejecutando = true;
    try {
      await ejecutar();
    } catch (error) {
      logger.error(
        { evento: `cu41_${tarea}_fallida`, err: error },
        'La tarea de estados de actividades no pudo ejecutarse; se reintenta en la próxima ejecución',
      );
    } finally {
      ejecutando = false;
    }
  };
}

/** CU41 RN1: el próximo momento en que corresponde archivar: hoy a las 23:55 en Uruguay, o mañana si ya pasó. */
export function proximoArchivado(ahora: Date): Date {
  const local = partesEnUruguay(ahora);
  // Diferencia entre la hora de Uruguay y UTC en este momento (Uruguay no tiene horario de verano desde 2015)
  const ahoraSinMilisegundos = Math.floor(ahora.getTime() / 1000) * 1000;
  const desfase = Date.UTC(local.anio, local.mes - 1, local.dia, local.hora, local.minuto, local.segundo) - ahoraSinMilisegundos;

  const hoy = Date.UTC(local.anio, local.mes - 1, local.dia, HORA_DE_ARCHIVADO.hora, HORA_DE_ARCHIVADO.minuto) - desfase;
  if (hoy > ahora.getTime()) {
    return new Date(hoy);
  }
  const manana = Date.UTC(local.anio, local.mes - 1, local.dia + 1, HORA_DE_ARCHIVADO.hora, HORA_DE_ARCHIVADO.minuto) - desfase;
  return new Date(manana);
}

interface PartesDeFecha {
  anio: number;
  mes: number;
  dia: number;
  hora: number;
  minuto: number;
  segundo: number;
}

const FORMATO_URUGUAY = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONA_HORARIA,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

function partesEnUruguay(fecha: Date): PartesDeFecha {
  const partes = Object.fromEntries(FORMATO_URUGUAY.formatToParts(fecha).map((parte) => [parte.type, parte.value]));
  return {
    anio: Number(partes.year),
    mes: Number(partes.month),
    dia: Number(partes.day),
    hora: Number(partes.hour),
    minuto: Number(partes.minute),
    segundo: Number(partes.second),
  };
}
