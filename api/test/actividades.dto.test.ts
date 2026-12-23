import { validar } from '../src/comun/validacion';
import { aFiltrosDeBusqueda, esquemaBusqueda, esquemaRemoverParticipante } from '../src/modulos/actividades/actividades.dto';

function filtrosDe(query: Record<string, string>) {
  return aFiltrosDeBusqueda(validar(esquemaBusqueda, query));
}

describe('CU08 – Filtros de la búsqueda', () => {
  it('dashboard: admite únicamente las tres secciones y descarta un usuario enviado por query', () => {
    for (const grupo of ['gestionando', 'unido', 'otras']) {
      expect(filtrosDe({ grupo })).toMatchObject({ grupo });
    }
    expect(() => filtrosDe({ grupo: 'todas-las-cuentas' })).toThrow(expect.objectContaining({ estado: 400 }));
    expect(validar(esquemaBusqueda, { grupo: 'unido', usuarioId: 'otra-persona' })).not.toHaveProperty('usuarioId');
  });
  it('FP: sin filtros busca todo, desde la página 1 y sin ubicación', () => {
    const datos = validar(esquemaBusqueda, {});
    expect(datos.pagina).toBe(1);
    expect(aFiltrosDeBusqueda(datos)).toEqual({
      deportes: [],
      departamentos: [],
      niveles: [],
      franjas: [],
      desde: undefined,
      hasta: undefined,
      cupoMaximo: undefined,
      texto: undefined,
      orden: 'recomendadas',
      ubicacion: undefined,
    });
  });

  it('búsqueda: el texto llega sin espacios de más y vacío equivale a sin búsqueda', () => {
    expect(filtrosDe({ texto: '  La Paloma ' })).toMatchObject({ texto: 'La Paloma' });
    expect(filtrosDe({ texto: '   ' }).texto).toBeUndefined();
  });

  it('búsqueda: con menos de dos letras o más de 100 caracteres responde 400', () => {
    expect(() => filtrosDe({ texto: 'a' })).toThrow(expect.objectContaining({ estado: 400 }));
    expect(() => filtrosDe({ texto: 'x'.repeat(101) })).toThrow(expect.objectContaining({ estado: 400 }));
  });

  it('orden: admite recomendadas, proximas y cercanas; otro valor responde 400', () => {
    for (const orden of ['recomendadas', 'proximas', 'cercanas']) {
      expect(filtrosDe({ orden })).toMatchObject({ orden });
    }
    expect(() => filtrosDe({ orden: 'precio' })).toThrow(expect.objectContaining({ estado: 400 }));
  });

  it('RN5: los filtros con varios valores llegan separados por coma', () => {
    const filtros = filtrosDe({
      deportes: '1, 3',
      departamentos: 'Rocha,Maldonado',
      niveles: 'principiante,avanzado',
      franjas: 'manana,noche',
    });
    expect(filtros).toMatchObject({
      deportes: [1, 3],
      departamentos: ['Rocha', 'Maldonado'],
      niveles: ['principiante', 'avanzado'],
      franjas: ['manana', 'noche'],
    });
  });

  it('A2: las dos fechas son opcionales; se puede indicar solo una', () => {
    expect(filtrosDe({ desde: '2026-11-14' })).toMatchObject({ desde: '2026-11-14', hasta: undefined });
    expect(filtrosDe({ hasta: '2026-11-20' })).toMatchObject({ desde: undefined, hasta: '2026-11-20' });
  });

  it('A2: "hasta" no puede ser anterior a "desde"', () => {
    expect(() => filtrosDe({ desde: '2026-11-20', hasta: '2026-11-14' })).toThrow(
      expect.objectContaining({ estado: 400, campos: { hasta: 'La fecha "hasta" no puede ser anterior a "desde".' } }),
    );
  });

  it('A3: la cantidad máxima de personas es un entero mayor que 0', () => {
    expect(filtrosDe({ cupoMaximo: '6' }).cupoMaximo).toBe(6);
    expect(() => filtrosDe({ cupoMaximo: '0' })).toThrow(expect.objectContaining({ estado: 400 }));
  });

  it('RN1: la ubicación para ordenar por cercanía necesita latitud y longitud', () => {
    expect(filtrosDe({ lat: '-34.9', lng: '-56.16' }).ubicacion).toEqual({ lat: -34.9, lng: -56.16 });
    expect(() => filtrosDe({ lat: '-34.9' })).toThrow(expect.objectContaining({ estado: 400 }));
  });

  it('rechaza valores que no existen con 400', () => {
    expect(() => filtrosDe({ niveles: 'experto' })).toThrow(expect.objectContaining({ estado: 400 }));
    expect(() => filtrosDe({ franjas: 'madrugada' })).toThrow(expect.objectContaining({ estado: 400 }));
    expect(() => filtrosDe({ departamentos: 'Buenos Aires' })).toThrow(expect.objectContaining({ estado: 400 }));
    expect(() => filtrosDe({ deportes: 'surf' })).toThrow(expect.objectContaining({ estado: 400 }));
    expect(() => filtrosDe({ desde: '14/11/2026' })).toThrow(expect.objectContaining({ estado: 400 }));
  });
});

describe('CU31 – motivo de la remoción', () => {
  it('es opcional: sin cuerpo o sin motivo queda null', () => {
    expect(esquemaRemoverParticipante.parse({})).toEqual({ motivo: null });
    expect(esquemaRemoverParticipante.parse({ motivo: null })).toEqual({ motivo: null });
  });

  it('un motivo vacío o solo con espacios cuenta como que no se indicó', () => {
    expect(esquemaRemoverParticipante.parse({ motivo: '   ' })).toEqual({ motivo: null });
  });

  it('se recortan los espacios de los extremos', () => {
    expect(esquemaRemoverParticipante.parse({ motivo: '  No vino  ' })).toEqual({ motivo: 'No vino' });
  });

  it('acepta hasta 200 caracteres y rechaza más', () => {
    expect(esquemaRemoverParticipante.safeParse({ motivo: 'a'.repeat(200) }).success).toBe(true);
    expect(esquemaRemoverParticipante.safeParse({ motivo: 'a'.repeat(201) }).success).toBe(false);
  });

  it('no acepta campos que no existen', () => {
    expect(esquemaRemoverParticipante.safeParse({ motivo: 'x', usuarioId: 'otro' }).success).toBe(false);
  });
});
