import type { GastoPagado } from '../src/modulos/gastos/reparto.repositorio';
import { AppError } from '../src/comun/errores';
import type { EstadoActividad } from '../src/modulos/actividades/actividad.entidad';
import { esquemaRemoverParticipante } from '../src/modulos/actividades/actividades.dto';
import { crearEventosDeActividades, type ParticipanteRemovido } from '../src/modulos/actividades/actividades.eventos';
import type { ActividadParaRemocion } from '../src/modulos/actividades/actividades.repositorio';
import {
  RemoverParticipanteServicio,
  type DependenciasRemoverParticipante,
} from '../src/modulos/actividades/remover-participante.servicio';
import { ACTIVIDAD_ID, crearActividad, ORGANIZADORA } from './dobles-actividades';

const PARTICIPANTE = 'usuario-participante';
const PARTICIPACION = 'participacion-del-participante';
const ANTES_DEL_INICIO = new Date('2026-11-06T10:30:00.000Z');
const DESPUES_DEL_INICIO = new Date('2026-11-07T11:00:00.000Z');

interface Escenario {
  saldo?: number;
  gastosPagados?: GastoPagado[];
  estado?: EstadoActividad;
  cupoMaximo?: number;
  cuposOcupados?: number;
  participa?: boolean;
  esOrganizador?: boolean;
  cantidadInvitados?: number;
  existe?: boolean;
  /** La baja no encuentra la participación vigente (no debería pasar con la actividad bloqueada, pero se contempla). */
  noRegistra?: boolean;
  falla?: Error;
  ahora?: Date;
}

/** Doble en memoria de la transacción: guarda qué participación salió y con qué motivo. */
function preparar(escenario: Escenario = {}) {
  const salidas: { participacionId: string; motivo: string | null }[] = [];
  const eventosRecibidos: ParticipanteRemovido[] = [];
  const logger = { error: jest.fn() };
  const eventos = crearEventosDeActividades(logger);
  eventos.participanteRemovido.suscribir((evento) => {
    eventosRecibidos.push(evento);
  });

  const participa = escenario.participa ?? true;
  const encontrada: ActividadParaRemocion = {
    actividad: crearActividad({
      estado: escenario.estado ?? 'programada',
      cupoMaximo: escenario.cupoMaximo ?? 6,
      cuposOcupados: escenario.cuposOcupados ?? 4,
    }),
    removido: {
      participacionId: participa ? PARTICIPACION : null,
      participa,
      esOrganizador: escenario.esOrganizador ?? false,
      cantidadInvitados: escenario.cantidadInvitados ?? 0,
    },
  };
  const repositorio = {
    bloquearParaRemocion: jest.fn(async () => (escenario.existe === false ? null : encontrada)),
    registrarSalida: jest.fn(async (participacionId: string, motivo: string | null) => {
      if (escenario.falla) throw escenario.falla;
      if (escenario.noRegistra) return false;
      salidas.push({ participacionId, motivo });
      return true;
    }),
  };
  const gastos = {
    calcularBalancesSiSale: jest.fn(async () =>
      escenario.saldo ? [{ deudorId: PARTICIPACION, acreedorId: 'otra-participacion', montoCentesimos: escenario.saldo }] : [],
    ),
  };
  const reparto = {
    gastosPagadosPor: jest.fn(async () => escenario.gastosPagados ?? []),
    quitarDeGastosParaTodos: jest.fn().mockResolvedValue(undefined),
    recalcular: jest.fn().mockResolvedValue(undefined),
  };
  const dependencias: DependenciasRemoverParticipante = {
    transaccion: async (operacion) => operacion(repositorio, gastos, reparto),
    eventos,
    logger,
    estados: { iniciarSiCorresponde: jest.fn(async () => true) },
    ahora: () => escenario.ahora ?? ANTES_DEL_INICIO,
  };
  return {
    servicio: new RemoverParticipanteServicio(dependencias),
    dependencias,
    repositorio,
    reparto,
    salidas,
    eventosRecibidos,
    logger,
  };
}

function datos(cambios: Record<string, unknown> = {}) {
  return esquemaRemoverParticipante.parse(cambios);
}

/** notificar() no espera a los observadores: se deja correr la cola de microtareas antes de verificar. */
const terminarObservadores = () => new Promise((resolve) => setImmediate(resolve));

async function codigoDeError(promesa: Promise<unknown>): Promise<string> {
  try {
    await promesa;
  } catch (error) {
    if (error instanceof AppError) return `${error.estado} ${error.codigo}`;
    throw error;
  }
  throw new Error('Se esperaba un error');
}

describe('CU31 – Remover a un participante', () => {
  it('FP: quita la participación, devuelve los cupos actualizados y avisa después del commit', async () => {
    const { servicio, salidas, eventosRecibidos } = preparar({ cupoMaximo: 6, cuposOcupados: 4 });

    const resultado = await servicio.remover(ORGANIZADORA, ACTIVIDAD_ID, PARTICIPANTE, datos());

    expect(resultado).toEqual({ actividadId: ACTIVIDAD_ID, cupoMaximo: 6, cuposOcupados: 3, cuposLibres: 3 });
    expect(salidas).toEqual([{ participacionId: PARTICIPACION, motivo: null }]);
    await terminarObservadores();
    expect(eventosRecibidos).toEqual([
      {
        actividadId: ACTIVIDAD_ID,
        nombreActividad: 'Surf en La Paloma',
        usuarioId: PARTICIPANTE,
        motivo: null,
        cuposLiberados: 1,
      },
    ]);
  });

  it('RN4: libera también los lugares de sus invitados externos', async () => {
    const { servicio, eventosRecibidos } = preparar({ cupoMaximo: 6, cuposOcupados: 6, cantidadInvitados: 2 });

    const resultado = await servicio.remover(ORGANIZADORA, ACTIVIDAD_ID, PARTICIPANTE, datos());

    expect(resultado).toMatchObject({ cuposOcupados: 3, cuposLibres: 3 });
    await terminarObservadores();
    expect(eventosRecibidos[0].cuposLiberados).toBe(3);
  });

  it('Paso 6 y 8: el motivo se guarda en la participación y viaja en el evento para la notificación', async () => {
    const { servicio, salidas, eventosRecibidos } = preparar();

    await servicio.remover(ORGANIZADORA, ACTIVIDAD_ID, PARTICIPANTE, datos({ motivo: '  No vino a las dos últimas  ' }));

    expect(salidas).toEqual([{ participacionId: PARTICIPACION, motivo: 'No vino a las dos últimas' }]);

    await terminarObservadores();
    expect(eventosRecibidos[0].motivo).toBe('No vino a las dos últimas');
  });

  it('RN1 / RNF-24: si quien pide no es el organizador, responde 403 y no cambia nada', async () => {
    const { servicio, salidas, eventosRecibidos } = preparar();

    expect(await codigoDeError(servicio.remover('otro-participante', ACTIVIDAD_ID, PARTICIPANTE, datos()))).toBe(
      '403 SOLO_ORGANIZADOR',
    );
    expect(salidas).toEqual([]);
    await terminarObservadores();
    expect(eventosRecibidos).toEqual([]);
  });

  it.each<EstadoActividad>(['iniciada', 'archivada', 'cancelada'])(
    'E2 / RN2: con la actividad %s responde 409',
    async (estado) => {
      const { servicio, salidas } = preparar({ estado });

      expect(await codigoDeError(servicio.remover(ORGANIZADORA, ACTIVIDAD_ID, PARTICIPANTE, datos()))).toBe(
        '409 ACTIVIDAD_NO_ADMITE_CAMBIOS',
      );
      expect(salidas).toEqual([]);
    },
  );

  it('E2: si ya llegó la hora de inicio, rechaza y pide al CU41 pasarla a Iniciada', async () => {
    const { servicio, dependencias, salidas } = preparar({ ahora: DESPUES_DEL_INICIO });

    expect(await codigoDeError(servicio.remover(ORGANIZADORA, ACTIVIDAD_ID, PARTICIPANTE, datos()))).toBe(
      '409 ACTIVIDAD_NO_ADMITE_CAMBIOS',
    );
    expect(dependencias.estados.iniciarSiCorresponde).toHaveBeenCalledWith(ACTIVIDAD_ID);
    expect(salidas).toEqual([]);
  });

  it('E3 / RN3: si el pedido apunta al organizador, lo rechaza aunque la opción no se ofrezca', async () => {
    const { servicio, salidas } = preparar({ esOrganizador: true });

    expect(await codigoDeError(servicio.remover(ORGANIZADORA, ACTIVIDAD_ID, ORGANIZADORA, datos()))).toBe(
      '409 NO_SE_PUEDE_REMOVER_ORGANIZADOR',
    );
    expect(salidas).toEqual([]);
  });

  it('E1: si la persona ya no forma parte, responde 409 sin avisar a nadie', async () => {
    const { servicio, repositorio, eventosRecibidos } = preparar({ participa: false });

    expect(await codigoDeError(servicio.remover(ORGANIZADORA, ACTIVIDAD_ID, PARTICIPANTE, datos()))).toBe(
      '409 PARTICIPANTE_NO_ENCONTRADO',
    );
    expect(repositorio.registrarSalida).not.toHaveBeenCalled();
    await terminarObservadores();
    expect(eventosRecibidos).toEqual([]);
  });

  it('E1: si la baja no encuentra la participación vigente, responde igual que si ya no formara parte', async () => {
    const { servicio, eventosRecibidos } = preparar({ noRegistra: true });

    expect(await codigoDeError(servicio.remover(ORGANIZADORA, ACTIVIDAD_ID, PARTICIPANTE, datos()))).toBe(
      '409 PARTICIPANTE_NO_ENCONTRADO',
    );
    await terminarObservadores();
    expect(eventosRecibidos).toEqual([]);
  });

  it('Si la actividad no existe, responde 404 ACTIVIDAD_NO_DISPONIBLE', async () => {
    const { servicio } = preparar({ existe: false });

    expect(await codigoDeError(servicio.remover(ORGANIZADORA, ACTIVIDAD_ID, PARTICIPANTE, datos()))).toBe(
      '404 ACTIVIDAD_NO_DISPONIBLE',
    );
  });

  it('ER1: un error inesperado se registra en el log, se propaga y no se avisa a nadie', async () => {
    const falla = new Error('conexión perdida');
    const { servicio, logger, eventosRecibidos } = preparar({ falla });

    await expect(servicio.remover(ORGANIZADORA, ACTIVIDAD_ID, PARTICIPANTE, datos())).rejects.toBe(falla);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ evento: 'cu31_remocion_fallida', actividadId: ACTIVIDAD_ID, usuarioIdARemover: PARTICIPANTE }),
      expect.any(String),
    );
    await terminarObservadores();
    expect(eventosRecibidos).toEqual([]);
  });

  it('RN9: quita sus partes y vuelve a dividir los gastos en la misma transacción', async () => {
    const { servicio, reparto } = preparar();
    await servicio.remover(ORGANIZADORA, ACTIVIDAD_ID, PARTICIPANTE, datos());
    expect(reparto.quitarDeGastosParaTodos).toHaveBeenCalledWith(ACTIVIDAD_ID, PARTICIPACION);
    expect(reparto.recalcular).toHaveBeenCalledWith(ACTIVIDAD_ID, PARTICIPACION, 'remocion');
  });

  it('E4 / RN10: con gastos pagados o saldos no lo remueve', async () => {
    const gasto = { id: 'g', concepto: 'Nafta', montoCentesimos: 1, version: 1, hayOtrosEnElReparto: true };
    for (const escenario of [{ gastosPagados: [gasto] }, { saldo: 500 }]) {
      const { servicio, salidas } = preparar(escenario);
      expect(await codigoDeError(servicio.remover(ORGANIZADORA, ACTIVIDAD_ID, PARTICIPANTE, datos()))).toBe(
        '409 PARTICIPANTE_CON_GASTOS',
      );
      expect(salidas).toEqual([]);
    }
  });
});
