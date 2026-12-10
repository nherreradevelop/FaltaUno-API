import { crearEventosDeActividades, type ActividadArchivada } from '../src/modulos/actividades/actividades.eventos';
import {
  EstadosActividadesServicio,
  type DependenciasEstadosActividades,
} from '../src/modulos/estados-actividades/estados-actividades.servicio';

const AHORA = new Date('2026-11-28T15:00:00.000Z');

/** Actividad en memoria: lo mínimo que miran las tareas de CU41. */
interface ActividadFalsa {
  estado: 'programada' | 'iniciada' | 'archivada' | 'cancelada';
  nombre: string;
  /** Lo que tiene que pasar al cambiarla: true = cambia, false = otro ya la cambió (E1/E2), Error = falla (ER1). */
  alActualizar?: boolean | Error;
  participantes?: string[];
  invitacionesPendientes?: number;
}

function preparar(actividades: Record<string, ActividadFalsa>) {
  const archivadas: ActividadArchivada[] = [];
  const logger = { info: jest.fn(), error: jest.fn() };
  const eventos = crearEventosDeActividades(logger);
  eventos.actividadArchivada.suscribir((evento) => {
    archivadas.push(evento);
  });
  const transacciones = { confirmadas: 0, revertidas: 0 };

  const repositorio = {
    buscarParaIniciar: jest.fn(async () =>
      Object.entries(actividades)
        .filter(([, actividad]) => actividad.estado === 'programada')
        .map(([id]) => id),
    ),
    buscarParaArchivar: jest.fn(async () =>
      Object.entries(actividades)
        .filter(([, actividad]) => actividad.estado === 'iniciada')
        .map(([id]) => id),
    ),
    iniciar: jest.fn(async (id: string) => actualizar(id, 'iniciada') !== null),
    archivar: jest.fn(async (id: string) => actualizar(id, 'archivada')),
    vencerInvitacionesPendientes: jest.fn(async (id: string) => {
      actividades[id].invitacionesPendientes = 0;
    }),
    buscarParticipantes: jest.fn(async (id: string) => actividades[id].participantes ?? []),
  };

  function actualizar(id: string, nuevoEstado: ActividadFalsa['estado']): string | null {
    const actividad = actividades[id];
    if (actividad.alActualizar instanceof Error) throw actividad.alActualizar;
    if (actividad.alActualizar === false) return null;
    actividad.estado = nuevoEstado;
    return actividad.nombre;
  }

  const dependencias: DependenciasEstadosActividades = {
    repositorio,
    // Transacción en memoria: si la operación falla, deshace lo que cambió esa actividad
    enTransaccion: async (operacion) => {
      const copia = JSON.parse(JSON.stringify(actividades)) as typeof actividades;
      try {
        const resultado = await operacion(repositorio);
        transacciones.confirmadas++;
        return resultado;
      } catch (error) {
        Object.assign(actividades, copia);
        transacciones.revertidas++;
        throw error;
      }
    },
    eventos,
    logger,
    ahora: () => AHORA,
  };
  return { servicio: new EstadosActividadesServicio(dependencias), repositorio, archivadas, logger, transacciones };
}

const terminarObservadores = () => new Promise((resolve) => setImmediate(resolve));

describe('CU41 – tarea de inicio de actividades (servicio)', () => {
  it('FP pasos 2 y 3: pasa a Iniciada las Programadas con el inicio cumplido y lo registra (paso 8)', async () => {
    const actividades: Record<string, ActividadFalsa> = {
      a1: { estado: 'programada', nombre: 'Surf' },
      a2: { estado: 'programada', nombre: 'Trekking' },
    };
    const { servicio, repositorio, logger } = preparar(actividades);

    const resultado = await servicio.iniciarActividades();

    expect(repositorio.buscarParaIniciar).toHaveBeenCalledWith(AHORA);
    expect(repositorio.iniciar).toHaveBeenCalledWith('a1', AHORA);
    expect(resultado).toEqual({ actualizadas: ['a1', 'a2'], fallidas: [] });
    expect(actividades.a1.estado).toBe('iniciada');
    expect(logger.info).toHaveBeenCalledWith(
      { evento: 'cu41_inicio_ejecutada', actualizadas: 2, fallidas: [] },
      expect.any(String),
    );
  });

  it('A1: sin actividades para iniciar no cambia nada y deja constancia en el log', async () => {
    const { servicio, logger } = preparar({});
    expect(await servicio.iniciarActividades()).toEqual({ actualizadas: [], fallidas: [] });
    expect(logger.info).toHaveBeenCalledWith({ evento: 'cu41_inicio_sin_cambios' }, expect.any(String));
  });

  it('E1 y E2 / RN6: si otro caso de uso u otra ejecución ya la cambió, no la cuenta como actualizada', async () => {
    const { servicio } = preparar({ a1: { estado: 'programada', nombre: 'Surf', alActualizar: false } });
    expect(await servicio.iniciarActividades()).toEqual({ actualizadas: [], fallidas: [] });
  });

  it('ER1: si una falla, se registra con su id, conserva su estado y sigue con las demás', async () => {
    const actividades: Record<string, ActividadFalsa> = {
      a1: { estado: 'programada', nombre: 'Surf', alActualizar: new Error('se cortó la base') },
      a2: { estado: 'programada', nombre: 'Trekking' },
    };
    const { servicio, logger } = preparar(actividades);

    expect(await servicio.iniciarActividades()).toEqual({ actualizadas: ['a2'], fallidas: ['a1'] });
    expect(actividades.a1.estado).toBe('programada');
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ evento: 'cu41_inicio_actividad_fallida', actividadId: 'a1' }),
      expect.any(String),
    );
  });

  it('ER3: si no se puede buscar las actividades, la ejecución falla entera y se reintenta en la próxima', async () => {
    const { servicio, repositorio } = preparar({});
    repositorio.buscarParaIniciar.mockRejectedValueOnce(new Error('base caída'));
    await expect(servicio.iniciarActividades()).rejects.toThrow('base caída');
  });
});

describe('CU41 – inicio a demanda al consultar una actividad (servicio)', () => {
  it('pasa a Iniciada esa actividad en su propia transacción y devuelve true', async () => {
    const actividades: Record<string, ActividadFalsa> = { a1: { estado: 'programada', nombre: 'Surf' } };
    const { servicio, repositorio, transacciones } = preparar(actividades);

    expect(await servicio.iniciarSiCorresponde('a1')).toBe(true);

    expect(repositorio.iniciar).toHaveBeenCalledWith('a1', AHORA);
    expect(repositorio.buscarParaIniciar).not.toHaveBeenCalled();
    expect(actividades.a1.estado).toBe('iniciada');
    expect(transacciones.confirmadas).toBe(1);
  });

  it('E1 y E2: si no corresponde o la tarea ya la cambió, devuelve false', async () => {
    const { servicio } = preparar({ a1: { estado: 'programada', nombre: 'Surf', alActualizar: false } });
    expect(await servicio.iniciarSiCorresponde('a1')).toBe(false);
  });

  it('ER1: si falla, lo registra, conserva el estado y devuelve false sin propagar el error', async () => {
    const actividades: Record<string, ActividadFalsa> = {
      a1: { estado: 'programada', nombre: 'Surf', alActualizar: new Error('se cortó la base') },
    };
    const { servicio, logger } = preparar(actividades);

    expect(await servicio.iniciarSiCorresponde('a1')).toBe(false);

    expect(actividades.a1.estado).toBe('programada');
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ evento: 'cu41_inicio_a_demanda_fallido', actividadId: 'a1' }),
      expect.any(String),
    );
  });
});

describe('CU41 – tarea de archivado de actividades (servicio)', () => {
  it('FP pasos 6 y 7: archiva, vencen las invitaciones pendientes y avisa a los participantes después del commit', async () => {
    const actividades: Record<string, ActividadFalsa> = {
      a1: { estado: 'iniciada', nombre: 'Vóley', participantes: ['elian', 'diego'], invitacionesPendientes: 2 },
    };
    const { servicio, repositorio, archivadas, transacciones } = preparar(actividades);

    const resultado = await servicio.archivarActividades();

    expect(repositorio.buscarParaArchivar).toHaveBeenCalledWith(AHORA);
    expect(resultado).toEqual({ actualizadas: ['a1'], fallidas: [] });
    expect(actividades.a1).toMatchObject({ estado: 'archivada', invitacionesPendientes: 0 });
    expect(transacciones.confirmadas).toBe(1);
    await terminarObservadores();
    expect(archivadas).toEqual([{ actividadId: 'a1', nombre: 'Vóley', participantes: ['elian', 'diego'] }]);
  });

  it('A1: sin actividades para archivar no cambia nada y deja constancia en el log', async () => {
    const { servicio, logger } = preparar({});
    expect(await servicio.archivarActividades()).toEqual({ actualizadas: [], fallidas: [] });
    expect(logger.info).toHaveBeenCalledWith({ evento: 'cu41_archivado_sin_cambios' }, expect.any(String));
  });

  it('E1 y E2 / RN6: si ya no corresponde archivarla, no vence invitaciones ni notifica', async () => {
    const actividades: Record<string, ActividadFalsa> = {
      a1: { estado: 'iniciada', nombre: 'Vóley', alActualizar: false, invitacionesPendientes: 1 },
    };
    const { servicio, repositorio, archivadas } = preparar(actividades);

    expect(await servicio.archivarActividades()).toEqual({ actualizadas: [], fallidas: [] });
    expect(repositorio.vencerInvitacionesPendientes).not.toHaveBeenCalled();
    await terminarObservadores();
    expect(archivadas).toEqual([]);
  });

  it('ER1: si falla a mitad del archivado, la transacción se revierte, no se notifica y sigue con las demás', async () => {
    const actividades: Record<string, ActividadFalsa> = {
      a1: { estado: 'iniciada', nombre: 'Vóley', invitacionesPendientes: 1 },
      a2: { estado: 'iniciada', nombre: 'Surf', participantes: ['carla'] },
    };
    const { servicio, repositorio, archivadas, transacciones } = preparar(actividades);
    repositorio.vencerInvitacionesPendientes.mockImplementationOnce(async () => {
      throw new Error('falló la consulta');
    });

    expect(await servicio.archivarActividades()).toEqual({ actualizadas: ['a2'], fallidas: ['a1'] });
    expect(actividades.a1).toMatchObject({ estado: 'iniciada', invitacionesPendientes: 1 });
    expect(transacciones).toEqual({ confirmadas: 1, revertidas: 1 });
    await terminarObservadores();
    expect(archivadas.map((evento) => evento.actividadId)).toEqual(['a2']);
  });
});
