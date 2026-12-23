import { AppError } from '../src/comun/errores';
import type { EstadoActividad } from '../src/modulos/actividades/actividad.entidad';
import type { DetalleDeActividad } from '../src/modulos/actividades/actividades.repositorio';
import { SilenciarActividadServicio } from '../src/modulos/actividades/silenciar-actividad.servicio';
import { ACTIVIDAD_ID, ORGANIZADORA, crearActividad } from './dobles-actividades';

const PARTICIPANTE = 'usuario-participante';
const AJENO = 'usuario-ajeno';

/** Participaciones en memoria: la preferencia de cada usuario en la actividad, como la columna participacion.silenciada. */
class SilenciosEnMemoria {
  readonly silencios = new Map<string, boolean>([
    [ORGANIZADORA, false],
    [PARTICIPANTE, false],
  ]);
  /** Simula que el usuario dejó de participar entre la consulta y el guardado (E2). */
  saleAntesDeGuardar = false;

  constructor(private readonly estado: EstadoActividad | null = 'programada') {}

  async buscarDetalle(actividadId: string, usuarioId: string): Promise<DetalleDeActividad | null> {
    if (this.estado === null || actividadId !== ACTIVIDAD_ID) return null;
    const participa = this.silencios.has(usuarioId);
    return {
      actividad: crearActividad({ estado: this.estado }),
      organizador: null,
      pronostico: null,
      participaElUsuario: participa,
      silenciadaPorElUsuario: participa ? this.silencios.get(usuarioId)! : null,
    };
  }

  async cambiarSilencio(_actividadId: string, usuarioId: string, silenciada: boolean): Promise<boolean> {
    if (this.saleAntesDeGuardar || !this.silencios.has(usuarioId)) return false;
    this.silencios.set(usuarioId, silenciada);
    return true;
  }
}

function armar(estado: EstadoActividad | null = 'programada') {
  const actividades = new SilenciosEnMemoria(estado);
  return { actividades, servicio: new SilenciarActividadServicio({ actividades }) };
}

async function esperarNoDisponible(promesa: Promise<unknown>) {
  const error = await promesa.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AppError);
  expect(error).toMatchObject({ estado: 404, codigo: 'ACTIVIDAD_NO_DISPONIBLE' });
}

describe('CU20 – Silenciar actividad', () => {
  it('FP pasos 5 y 7: guarda el silencio del participante y lo devuelve confirmado', async () => {
    const { actividades, servicio } = armar();
    expect(await servicio.cambiarSilencio(PARTICIPANTE, ACTIVIDAD_ID, true)).toEqual({ silenciada: true });
    expect(actividades.silencios.get(PARTICIPANTE)).toBe(true);
  });

  it('RN1: no cambia la preferencia de los demás participantes', async () => {
    const { actividades, servicio } = armar();
    await servicio.cambiarSilencio(PARTICIPANTE, ACTIVIDAD_ID, true);
    expect(actividades.silencios.get(ORGANIZADORA)).toBe(false);
  });

  it('el organizador también puede silenciar (forma parte de la actividad)', async () => {
    const { actividades, servicio } = armar();
    await servicio.cambiarSilencio(ORGANIZADORA, ACTIVIDAD_ID, true);
    expect(actividades.silencios.get(ORGANIZADORA)).toBe(true);
  });

  it('con la actividad Iniciada también se puede silenciar', async () => {
    const { servicio } = armar('iniciada');
    expect(await servicio.cambiarSilencio(PARTICIPANTE, ACTIVIDAD_ID, true)).toEqual({ silenciada: true });
  });

  it('RN7: repetir "Silenciar actividad" mantiene el estado silenciado en lugar de alternarlo', async () => {
    const { actividades, servicio } = armar();
    await servicio.cambiarSilencio(PARTICIPANTE, ACTIVIDAD_ID, true);
    expect(await servicio.cambiarSilencio(PARTICIPANTE, ACTIVIDAD_ID, true)).toEqual({ silenciada: true });
    expect(actividades.silencios.get(PARTICIPANTE)).toBe(true);
  });

  it('A1: reactivar guarda que la actividad ya no está silenciada', async () => {
    const { actividades, servicio } = armar();
    await servicio.cambiarSilencio(PARTICIPANTE, ACTIVIDAD_ID, true);
    expect(await servicio.cambiarSilencio(PARTICIPANTE, ACTIVIDAD_ID, false)).toEqual({ silenciada: false });
    expect(actividades.silencios.get(PARTICIPANTE)).toBe(false);
  });

  it('E2: actividad inexistente → 404 ACTIVIDAD_NO_DISPONIBLE', async () => {
    const { servicio } = armar(null);
    await esperarNoDisponible(servicio.cambiarSilencio(PARTICIPANTE, ACTIVIDAD_ID, true));
  });

  it.each<EstadoActividad>(['cancelada', 'archivada'])(
    'E2: actividad %s → 404 y no se modifica la preferencia',
    async (estado) => {
      const { actividades, servicio } = armar(estado);
      await esperarNoDisponible(servicio.cambiarSilencio(PARTICIPANTE, ACTIVIDAD_ID, true));
      expect(actividades.silencios.get(PARTICIPANTE)).toBe(false);
    },
  );

  it('E2 / RNF-12: quien no participa recibe la misma respuesta que con una actividad inexistente', async () => {
    const { servicio } = armar();
    await esperarNoDisponible(servicio.cambiarSilencio(AJENO, ACTIVIDAD_ID, true));
  });

  it('E2: si dejó de participar antes de guardar, se rechaza el cambio', async () => {
    const { actividades, servicio } = armar();
    actividades.saleAntesDeGuardar = true;
    await esperarNoDisponible(servicio.cambiarSilencio(PARTICIPANTE, ACTIVIDAD_ID, true));
    expect(actividades.silencios.get(PARTICIPANTE)).toBe(false);
  });
});
