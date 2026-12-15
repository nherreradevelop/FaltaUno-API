import { ActividadesServicio } from '../src/modulos/actividades/actividades.servicio';
import { DetallesDeActividadEnMemoria, SIN_INICIO_A_DEMANDA } from './dobles-actividades';

describe('CU14 – Mis actividades vigentes', () => {
  const iniciada = {
    id: 'iniciada',
    nombre: 'Surf',
    deporte: { id: 1, nombre: 'Surf' },
    estado: 'iniciada' as const,
    fechaHoraInicio: new Date('2026-12-12T15:00:00Z'),
    departamento: 'Rocha',
    esOrganizador: true,
  };
  const programada = { ...iniciada, id: 'programada', estado: 'programada' as const, esOrganizador: false };

  function preparar() {
    const repositorio = new DetallesDeActividadEnMemoria();
    const consulta = jest.spyOn(repositorio, 'buscarPropiasDeParticipante');
    const servicio = new ActividadesServicio({ actividades: repositorio, estados: SIN_INICIO_A_DEMANDA });
    return { consulta, servicio };
  }

  it('FP: muestra ambos estados y roles, con plazo solo para iniciadas e identidad tomada de la sesión', async () => {
    const { consulta, servicio } = preparar();
    consulta.mockResolvedValue({ actividades: [iniciada, programada], hayMas: true });
    const resultado = await servicio.obtenerMisActividades('usuario-autenticado', 2);
    expect(consulta).toHaveBeenCalledWith('usuario-autenticado', 2, 10);
    expect(resultado).toEqual({
      actividades: [
        { ...iniciada, fechaHoraInicio: '2026-12-12T15:00:00.000Z', fechaLimiteGastos: '2026-12-26T15:00:00.000Z' },
        { ...programada, fechaHoraInicio: '2026-12-12T15:00:00.000Z', fechaLimiteGastos: null },
      ],
      pagina: 2,
      hayMas: true,
    });
  });

  it('E1: devuelve una lista vacía válida', async () => {
    const { consulta, servicio } = preparar();
    consulta.mockResolvedValue({ actividades: [], hayMas: false });
    await expect(servicio.obtenerMisActividades('usuario', 1)).resolves.toEqual({ actividades: [], pagina: 1, hayMas: false });
  });

  it('ER1: propaga la falla técnica sin convertirla en una lista vacía', async () => {
    const { consulta, servicio } = preparar();
    consulta.mockRejectedValue(new Error('Base no disponible'));
    await expect(servicio.obtenerMisActividades('usuario', 1)).rejects.toThrow('Base no disponible');
  });
});
