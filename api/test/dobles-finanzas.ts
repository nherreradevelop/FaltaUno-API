import type { Ejecutor } from '../src/infra/postgres';
import { GastosRepositorio } from '../src/modulos/gastos/gastos.repositorio';
import { GastosServicio } from '../src/modulos/gastos/gastos.servicio';
import { PagosRepositorio } from '../src/modulos/pagos/pagos.repositorio';
import { PagosServicio } from '../src/modulos/pagos/pagos.servicio';
import type { GastoDto, DatosGasto } from '../src/modulos/gastos/gastos.dto';
import type { PagoDto } from '../src/modulos/pagos/pagos.dto';
import type { PersonaGasto } from '../src/modulos/gastos/gasto.entidad';

const id = (numero: number) => `00000000-0000-4000-8000-${String(numero).padStart(12, '0')}`;
export const YO = id(1);
export const OTRO = id(2);
export const ACTIVIDAD = id(10);
export const PARTICIPACION = id(11);
export const PARTICIPACION_OTRO = id(12);
export const INVITADO = id(13);
export const GASTO_ID = id(20);
export const PAGO_ID = id(21);
export const AHORA = new Date('2026-12-14T18:00:00Z');
export const INICIO = new Date('2026-12-13T18:00:00Z');
export const CLAVE = 'intento-prueba-finanzas';
export const PERSONAS: PersonaGasto[] = [
  {
    id: `p:${PARTICIPACION}`,
    participacionId: PARTICIPACION,
    invitadoId: null,
    usuarioId: YO,
    nombre: 'Ana',
    responsable: 'Ana',
  },
  {
    id: `p:${PARTICIPACION_OTRO}`,
    participacionId: PARTICIPACION_OTRO,
    invitadoId: null,
    usuarioId: OTRO,
    nombre: 'Bruno',
    responsable: 'Bruno',
  },
  {
    id: `i:${INVITADO}`,
    participacionId: PARTICIPACION,
    invitadoId: INVITADO,
    usuarioId: YO,
    nombre: 'Invitado',
    responsable: 'Ana',
  },
];
export const DATOS_GASTO: DatosGasto = {
  concepto: 'Agua',
  montoCentesimos: 1001,
  pagadorId: PERSONAS[0].id,
  participantes: [PERSONAS[0].id, PERSONAS[1].id],
  paraTodos: false,
  comprobanteId: null,
};
export const GASTO: GastoDto = {
  id: GASTO_ID,
  actividadId: ACTIVIDAD,
  registradoPorId: PARTICIPACION,
  concepto: 'Agua',
  montoCentesimos: 1001,
  pagadorId: PERSONAS[0].id,
  version: 2,
  fechaRegistro: INICIO.toISOString(),
  eliminado: false,
  partes: [
    { personaId: PERSONAS[0].id, participacionId: PARTICIPACION, montoCentesimos: 501 },
    { personaId: PERSONAS[1].id, participacionId: PARTICIPACION_OTRO, montoCentesimos: 500 },
  ],
  paraTodos: false,
  cerrado: false,
  comprobante: null,
};
export const PAGO: PagoDto = {
  id: PAGO_ID,
  actividadId: ACTIVIDAD,
  pagadorId: PARTICIPACION,
  receptorId: PARTICIPACION_OTRO,
  registradoPorId: PARTICIPACION,
  montoCentesimos: 400,
  version: 2,
  fechaRegistro: INICIO.toISOString(),
  eliminado: false,
  cerrado: false,
  comprobante: null,
};
export const DEUDA = { deudorId: PARTICIPACION, acreedorId: PARTICIPACION_OTRO, montoCentesimos: 1000 };

// Una llamada no sustituida falla: ninguna prueba unitaria puede consultar una base de datos por accidente.
const sinSql: Ejecutor = {
  query: async () => {
    throw new Error('La prueba unitaria intentó ejecutar SQL.');
  },
};

export function dobleGastos(repo = new GastosRepositorio(sinSql)) {
  const actividad = jest
    .spyOn(repo, 'actividad')
    .mockResolvedValue({ estado: 'iniciada', inicio: INICIO, participacion_id: PARTICIPACION, comprobante_obligatorio: false });
  const personas = jest.spyOn(repo, 'personas').mockResolvedValue(PERSONAS);
  jest.spyOn(repo, 'personasQueSalieron').mockResolvedValue([]);
  const usoDeComprobante = jest.spyOn(repo.comprobantes, 'uso').mockResolvedValue(null);
  const guardarSinMontos = jest.spyOn(repo, 'guardarSinMontos').mockResolvedValue();
  const detalle = jest.spyOn(repo, 'detalle').mockImplementation(async (_actividad, gastoId) => ({ ...GASTO, id: gastoId }));
  const listar = jest.spyOn(repo, 'listar').mockResolvedValue({ gastos: [GASTO], siguienteCursor: null });
  const balances = jest.spyOn(repo, 'balances').mockResolvedValue([DEUDA]);
  const bloquearOperacion = jest.spyOn(repo, 'bloquearOperacion').mockResolvedValue();
  const operacion = jest.spyOn(repo, 'operacion').mockResolvedValue(null);
  const confirmarOperacion = jest.spyOn(repo, 'confirmarOperacion').mockResolvedValue();
  const guardar = jest.spyOn(repo, 'guardar').mockResolvedValue();
  const eliminar = jest.spyOn(repo, 'eliminar').mockResolvedValue();
  const recalcular = jest.spyOn(repo, 'recalcular').mockResolvedValue();
  const encolarNotificaciones = jest.spyOn(repo, 'encolarNotificaciones').mockResolvedValue();
  const auditar = jest.spyOn(repo, 'auditar').mockResolvedValue();
  return {
    repo,
    actividad,
    personas,
    usoDeComprobante,
    guardarSinMontos,
    detalle,
    listar,
    balances,
    bloquearOperacion,
    operacion,
    confirmarOperacion,
    guardar,
    eliminar,
    recalcular,
    encolarNotificaciones,
    auditar,
  };
}

/** Separa el repositorio transaccional de la auditoría posterior a un fallo y permite simular un COMMIT fallido. */
export function armarGastos() {
  const tx = dobleGastos();
  const fuera = dobleGastos();
  const control: { confirmada: boolean; falloCommit: Error | null } = { confirmada: false, falloCommit: null };
  const notificar = jest.fn(() => {
    expect(control.confirmada).toBe(true);
  });
  const alFallarAuditoria = jest.fn();
  const servicio = new GastosServicio({
    repositorio: fuera.repo,
    ahora: () => AHORA,
    eventos: { notificar },
    alFallarAuditoria,
    transaccion: async (operacion) => {
      const resultado = await operacion(tx.repo);
      if (control.falloCommit) throw control.falloCommit;
      control.confirmada = true;
      return resultado;
    },
  });
  return { servicio, tx, fuera, control, notificar, alFallarAuditoria };
}

export function doblePagos() {
  const repo = new PagosRepositorio(sinSql);
  const gastos = dobleGastos(repo.gastos);
  const retencion = jest.spyOn(repo, 'retencion').mockResolvedValue({ vencido: false, hasta: null });
  const detalle = jest.spyOn(repo, 'detalle').mockImplementation(async (_actividad, pagoId) => ({ ...PAGO, id: pagoId }));
  const listar = jest.spyOn(repo, 'listar').mockResolvedValue({ pagos: [PAGO], siguienteCursor: null });
  const calcular = jest.spyOn(repo.balances, 'calcular').mockResolvedValue([DEUDA]);
  const recalcular = jest.spyOn(repo.balances, 'recalcular').mockResolvedValue();
  const guardar = jest.spyOn(repo, 'guardar').mockResolvedValue();
  const eliminar = jest.spyOn(repo, 'eliminar').mockResolvedValue();
  const bloquearOperacion = jest.spyOn(repo, 'bloquearOperacion').mockResolvedValue();
  const operacion = jest.spyOn(repo, 'operacion').mockResolvedValue(null);
  const confirmar = jest.spyOn(repo, 'confirmar').mockResolvedValue();
  return {
    repo,
    gastos,
    retencion,
    detalle,
    listar,
    calcular,
    recalcular,
    guardar,
    eliminar,
    bloquearOperacion,
    operacion,
    confirmar,
  };
}

export function armarPagos() {
  const tx = doblePagos();
  const fuera = doblePagos();
  const control: { confirmada: boolean; falloCommit: Error | null } = { confirmada: false, falloCommit: null };
  const notificar = jest.fn(() => {
    expect(control.confirmada).toBe(true);
  });
  const alFallarAuditoria = jest.fn();
  const servicio = new PagosServicio({
    repositorio: fuera.repo,
    eventos: { notificar },
    alFallarAuditoria,
    transaccion: async (operacion) => {
      const resultado = await operacion(tx.repo);
      if (control.falloCommit) throw control.falloCommit;
      control.confirmada = true;
      return resultado;
    },
  });
  return { servicio, tx, fuera, control, notificar, alFallarAuditoria };
}
