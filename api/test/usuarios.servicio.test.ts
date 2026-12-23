import { AppError } from '../src/comun/errores';
import type { ActividadDelHistorial } from '../src/modulos/actividades/actividades.repositorio';
import { validar } from '../src/comun/validacion';
import {
  esquemaBusquedaUsuarios,
  esquemaPaginaHistorial,
  TAMANO_PAGINA_BUSQUEDA,
  TAMANO_PAGINA_HISTORIAL,
} from '../src/modulos/usuarios/usuarios.dto';
import type { BusquedaDeUsuarios, PaginaDeUsuariosEncontrados } from '../src/modulos/usuarios/usuarios.repositorio';
import { UsuariosServicio, type DependenciasUsuarios } from '../src/modulos/usuarios/usuarios.servicio';
import {
  ActividadesEnMemoria,
  crearDeporte,
  crearUsuarioGuardado,
  DeportesEnMemoria,
  UsuariosEnMemoria,
  ValoracionesEnMemoria,
} from './dobles';
import { AmigosEnMemoria, crearAmistadGuardada } from './dobles-amigos';

const ANA = 'usuario-1';
const BRUNO = 'usuario-2';

function crearServicio(cambios: Partial<DependenciasUsuarios> = {}) {
  const dependencias: DependenciasUsuarios = {
    usuarios: new UsuariosEnMemoria([
      crearUsuarioGuardado({ biografia: 'Surfeo los fines de semana.' }),
      crearUsuarioGuardado({ id: BRUNO, nombre: 'Bruno Silva', email: 'bruno@faltauno.uy', biografia: 'Ciclista.' }),
    ]),
    deportes: new DeportesEnMemoria({ [ANA]: [crearDeporte(1, 'Surf')], [BRUNO]: [crearDeporte(3, 'Ciclismo')] }),
    valoraciones: new ValoracionesEnMemoria({ [BRUNO]: [5, 5, 4] }),
    actividades: new ActividadesEnMemoria({ [BRUNO]: crearHistorial(3) }),
    amigos: new AmigosEnMemoria(),
    busqueda: { buscarPorNombre: jest.fn().mockResolvedValue({ usuarios: [], hayMas: false }) },
    logger: { error: jest.fn() },
    ...cambios,
  };
  return new UsuariosServicio(dependencias);
}

function crearHistorial(cantidad: number): ActividadDelHistorial[] {
  return Array.from({ length: cantidad }, (_, indice) => ({
    id: `actividad-${indice + 1}`,
    nombre: `Salida ${indice + 1}`,
    deporte: 'Surf',
    fechaHoraInicio: new Date(Date.UTC(2026, 9, 30 - indice, 10)),
    estado: indice % 2 === 0 ? 'archivada' : 'cancelada',
  }));
}

describe('Usuario de la sesión actual (GET /api/usuarios/yo)', () => {
  it('devuelve los datos públicos del usuario de la sesión', async () => {
    await expect(crearServicio().obtenerUsuarioActual(ANA)).resolves.toEqual({
      id: ANA,
      nombre: 'Ana Pérez',
      email: 'ana@faltauno.uy',
      fotoUrl: null,
    });
  });

  it('si la cuenta ya no está activa responde 401 para que el cliente cierre la sesión', async () => {
    const servicio = crearServicio({ usuarios: new UsuariosEnMemoria([]) });
    await expect(servicio.obtenerUsuarioActual(ANA)).rejects.toMatchObject({ estado: 401, codigo: 'SESION_INVALIDA' });
    await expect(servicio.obtenerUsuarioActual(ANA)).rejects.toBeInstanceOf(AppError);
  });
});

describe('CU04 – Visualizar perfil de usuario', () => {
  it('FP: el perfil propio incluye nombre, foto, biografía, deportes, valoración, correo y esPropio', async () => {
    await expect(crearServicio().obtenerPerfil(ANA, ANA)).resolves.toEqual({
      id: ANA,
      nombre: 'Ana Pérez',
      email: 'ana@faltauno.uy',
      fotoUrl: null,
      biografia: 'Surfeo los fines de semana.',
      deportes: [{ id: 1, nombre: 'Surf' }],
      valoracionPromedio: null,
      cantidadValoraciones: 0,
      esPropio: true,
    });
  });

  it('FP / RN3: sin valoraciones, el promedio es null y la cantidad 0', async () => {
    const perfil = await crearServicio().obtenerPerfil(ANA, ANA);
    expect(perfil).toMatchObject({ valoracionPromedio: null, cantidadValoraciones: 0 });
  });

  it('FP / RN3: el perfil propio informa el promedio con 2 decimales y cuántas valoraciones recibió', async () => {
    const servicio = crearServicio({ valoraciones: new ValoracionesEnMemoria({ [ANA]: [5, 4, 4] }) });
    await expect(servicio.obtenerPerfil(ANA, ANA)).resolves.toMatchObject({ valoracionPromedio: 4.33, cantidadValoraciones: 3 });
  });

  it('FP: si la cuenta de la sesión ya no está activa responde 401', async () => {
    const servicio = crearServicio({ usuarios: new UsuariosEnMemoria([]) });
    await expect(servicio.obtenerPerfil(ANA, ANA)).rejects.toMatchObject({ estado: 401, codigo: 'SESION_INVALIDA' });
  });

  it('A1 / RN1: el perfil de otro usuario muestra la información pública, sin correo y sin edición (RN2)', async () => {
    const perfil = await crearServicio().obtenerPerfil(ANA, BRUNO);
    expect(perfil).toEqual({
      id: BRUNO,
      nombre: 'Bruno Silva',
      fotoUrl: null,
      biografia: 'Ciclista.',
      deportes: [{ id: 3, nombre: 'Ciclismo' }],
      valoracionPromedio: 4.67,
      cantidadActividades: 3,
      esPropio: false,
      amistad: { relacion: 'ninguna', solicitudId: null },
    });
    expect(perfil).not.toHaveProperty('email');
    expect(perfil).not.toHaveProperty('cantidadValoraciones');
  });

  describe('v2 (CU06): relación de amistad con el usuario del perfil', () => {
    const conVinculo = (cambios: Parameters<typeof crearAmistadGuardada>[0]) =>
      crearServicio({
        amigos: new AmigosEnMemoria([crearAmistadGuardada({ solicitanteId: ANA, destinatarioId: BRUNO, ...cambios })]),
      });

    it('si Ana le envió una solicitud a Bruno, Ana ve solicitudEnviada con el id para poder cancelarla', async () => {
      const perfil = await conVinculo({}).obtenerPerfil(ANA, BRUNO);
      expect(perfil).toMatchObject({ amistad: { relacion: 'solicitudEnviada', solicitudId: 'solicitud-existente' } });
    });

    it('si Bruno le envió una solicitud a Ana, Ana ve solicitudRecibida con el id para poder aceptarla', async () => {
      const perfil = await conVinculo({ solicitanteId: BRUNO, destinatarioId: ANA }).obtenerPerfil(ANA, BRUNO);
      expect(perfil).toMatchObject({ amistad: { relacion: 'solicitudRecibida', solicitudId: 'solicitud-existente' } });
    });

    it('si son amigos, ve amigos y sin solicitud pendiente', async () => {
      const perfil = await conVinculo({ estado: 'aceptada', fechaRespuesta: new Date() }).obtenerPerfil(ANA, BRUNO);
      expect(perfil).toMatchObject({ amistad: { relacion: 'amigos', solicitudId: null } });
    });

    it('el perfil propio no trae la relación', async () => {
      await expect(conVinculo({}).obtenerPerfil(ANA, ANA)).resolves.not.toHaveProperty('amistad');
    });
  });

  it('A1: sin actividades terminadas, la cantidad es 0', async () => {
    const servicio = crearServicio({ actividades: new ActividadesEnMemoria() });
    await expect(servicio.obtenerPerfil(ANA, BRUNO)).resolves.toMatchObject({ cantidadActividades: 0 });
  });

  it('E1: si el usuario no existe o cerró su cuenta → 404 PERFIL_NO_DISPONIBLE', async () => {
    await expect(crearServicio().obtenerPerfil(ANA, 'usuario-inexistente')).rejects.toMatchObject({
      estado: 404,
      codigo: 'PERFIL_NO_DISPONIBLE',
    });
  });

  it('ER1: si falla la base al cargar el perfil, el error se propaga y no se devuelve un perfil incompleto', async () => {
    const valoracionesQueFallan = {
      resumenRecibido: async () => {
        throw new Error('conexión perdida con PostgreSQL');
      },
    };
    const servicio = crearServicio({ valoraciones: valoracionesQueFallan });
    await expect(servicio.obtenerPerfil(ANA, BRUNO)).rejects.toThrow('conexión perdida con PostgreSQL');
  });
});

describe('CU04 FP paso 2 – Historial de actividades del perfil propio', () => {
  it(`devuelve la primera página de ${TAMANO_PAGINA_HISTORIAL} actividades e indica si hay más`, async () => {
    const actividades = new ActividadesEnMemoria({ [ANA]: crearHistorial(12) });
    const historial = await crearServicio({ actividades }).obtenerHistorial(ANA, 1);

    expect(historial.pagina).toBe(1);
    expect(historial.hayMas).toBe(true);
    expect(historial.actividades).toHaveLength(TAMANO_PAGINA_HISTORIAL);
    expect(historial.actividades[0]).toEqual({
      id: 'actividad-1',
      nombre: 'Salida 1',
      deporte: 'Surf',
      fechaHoraInicio: '2026-10-30T10:00:00.000Z',
      estado: 'archivada',
    });
    expect(actividades.pedidos).toEqual([{ usuarioId: ANA, pagina: 1, tamanoPagina: TAMANO_PAGINA_HISTORIAL }]);
  });

  it('la última página trae el resto y hayMas es false', async () => {
    const actividades = new ActividadesEnMemoria({ [ANA]: crearHistorial(12) });
    const historial = await crearServicio({ actividades }).obtenerHistorial(ANA, 2);

    expect(historial.actividades.map((actividad) => actividad.id)).toEqual(['actividad-11', 'actividad-12']);
    expect(historial.hayMas).toBe(false);
  });

  it('sin actividades terminadas devuelve una lista vacía', async () => {
    const historial = await crearServicio().obtenerHistorial(ANA, 1);
    expect(historial).toEqual({ actividades: [], pagina: 1, hayMas: false });
  });

  it('la página es 1 si no se indica, y se rechaza una página inválida con 400', () => {
    expect(validar(esquemaPaginaHistorial, {})).toEqual({ pagina: 1 });
    expect(validar(esquemaPaginaHistorial, { pagina: '3' })).toEqual({ pagina: 3 });
    expect(() => validar(esquemaPaginaHistorial, { pagina: '0' })).toThrow(expect.objectContaining({ estado: 400 }));
    expect(() => validar(esquemaPaginaHistorial, { pagina: 'abc' })).toThrow(expect.objectContaining({ estado: 400 }));
  });
});

describe('CU30 – Buscar usuarios', () => {
  const ENCONTRADO = {
    id: BRUNO,
    nombre: 'Bruno Silva',
    fotoUrl: null,
    deportes: [{ id: 3, nombre: 'Ciclismo' }],
    valoracionPromedio: 4.67,
    relacion: 'solicitudEnviada' as const,
  };

  function busquedaQueDevuelve(resultado: PaginaDeUsuariosEncontrados) {
    return {
      buscarPorNombre: jest.fn<Promise<PaginaDeUsuariosEncontrados>, [BusquedaDeUsuarios]>().mockResolvedValue(resultado),
    };
  }

  describe('FP paso 5 y A1: validación de lo que se busca', () => {
    it('FP paso 5: con menos de 2 letras (sin contar espacios) no se busca', () => {
      expect(() => validar(esquemaBusquedaUsuarios, { texto: ' a ' })).toThrow(AppError);
      expect(() => validar(esquemaBusquedaUsuarios, {})).toThrow(AppError);
      expect(validar(esquemaBusquedaUsuarios, { texto: '  Bru ' })).toEqual({ texto: 'Bru', deportes: [], pagina: 1 });
    });

    it('A1: los deportes llegan como ids separados por coma; vacío es sin filtro', () => {
      expect(validar(esquemaBusquedaUsuarios, { texto: 'an', deportes: '1,3' }).deportes).toEqual([1, 3]);
      expect(validar(esquemaBusquedaUsuarios, { texto: 'an', deportes: '' }).deportes).toEqual([]);
      expect(() => validar(esquemaBusquedaUsuarios, { texto: 'an', deportes: '1,surf' })).toThrow(AppError);
      expect(() => validar(esquemaBusquedaUsuarios, { texto: 'an', pagina: '0' })).toThrow(AppError);
    });
  });

  it('FP pasos 6 y 7: busca desde el usuario de la sesión, de a 20, y devuelve la información pública con la relación', async () => {
    const busqueda = busquedaQueDevuelve({ usuarios: [ENCONTRADO], hayMas: true });
    const servicio = crearServicio({ busqueda });

    const pagina = await servicio.buscarUsuarios(ANA, { texto: 'bru', deportes: [3], pagina: 2 });

    expect(busqueda.buscarPorNombre).toHaveBeenCalledWith({
      usuarioId: ANA,
      texto: 'bru',
      deportes: [3],
      pagina: 2,
      tamano: TAMANO_PAGINA_BUSQUEDA,
    });
    expect(pagina).toEqual({ usuarios: [ENCONTRADO], pagina: 2, hayMas: true });
    expect(pagina.usuarios[0]).not.toHaveProperty('email'); // RN2
  });

  it('E1: sin coincidencias devuelve una página vacía', async () => {
    const servicio = crearServicio({ busqueda: busquedaQueDevuelve({ usuarios: [], hayMas: false }) });
    await expect(servicio.buscarUsuarios(ANA, { texto: 'zzz', deportes: [], pagina: 1 })).resolves.toEqual({
      usuarios: [],
      pagina: 1,
      hayMas: false,
    });
  });

  it('ER1: si falla la base, registra el error sin el texto buscado y lo relanza', async () => {
    const logger = { error: jest.fn() };
    const busqueda = { buscarPorNombre: jest.fn().mockRejectedValue(new Error('conexión perdida con PostgreSQL')) };
    const servicio = crearServicio({ busqueda, logger });

    await expect(servicio.buscarUsuarios(ANA, { texto: 'Bruno Silva', deportes: [], pagina: 1 })).rejects.toThrow(
      'conexión perdida con PostgreSQL',
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ evento: 'cu30_busqueda_fallida', usuarioId: ANA }),
      expect.any(String),
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('Bruno Silva');
  });
});
