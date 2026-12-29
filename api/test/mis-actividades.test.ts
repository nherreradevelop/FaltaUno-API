import { ActividadesServicio } from '../src/modulos/actividades/actividades.servicio';
import { DetallesDeActividadEnMemoria, SIN_INICIO_A_DEMANDA } from './dobles-actividades';

describe('CU14 – Mis actividades vigentes', () => {
  const iniciada = {
    id: 'iniciada',
    nombre: 'Surf',
    deporte: { id: 1, nombre: 'Surf', icono: 'surf' },
    estado: 'iniciada' as const,
    fechaHoraInicio: new Date('2026-12-12T15:00:00Z'),
    departamento: 'Rocha',
    esOrganizador: true,
    cupoMaximo: 8,
    cuposOcupados: 5,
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
    expect(consulta).toHaveBeenCalledWith('usuario-autenticado', 2, 10, ['programada', 'iniciada']);
    expect(resultado).toEqual({
      actividades: [
        {
          ...iniciada,
          fechaHoraInicio: '2026-12-12T15:00:00.000Z',
          fechaLimiteGastos: '2026-12-26T15:00:00.000Z',
          cuposLibres: 3,
        },
        { ...programada, fechaHoraInicio: '2026-12-12T15:00:00.000Z', fechaLimiteGastos: null, cuposLibres: 3 },
      ],
      pagina: 2,
      hayMas: true,
    });
  });

  it('Próximas actividades: con estado programada consulta solo ese estado', async () => {
    const { consulta, servicio } = preparar();
    consulta.mockResolvedValue({ actividades: [programada], hayMas: false });
    const resultado = await servicio.obtenerMisActividades('usuario-autenticado', 1, 'programada');
    expect(consulta).toHaveBeenCalledWith('usuario-autenticado', 1, 10, ['programada']);
    expect(resultado.actividades.map((actividad) => actividad.id)).toEqual(['programada']);
  });

  it('Cupos: como en Explorar, los libres nunca son negativos aunque haya más ocupados que el máximo', async () => {
    const { consulta, servicio } = preparar();
    consulta.mockResolvedValue({ actividades: [{ ...programada, cupoMaximo: 4, cuposOcupados: 6 }], hayMas: false });
    const resultado = await servicio.obtenerMisActividades('usuario', 1);
    expect(resultado.actividades[0]).toMatchObject({ cupoMaximo: 4, cuposOcupados: 6, cuposLibres: 0 });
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
