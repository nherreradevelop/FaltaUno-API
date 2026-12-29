import { armarTarjeta, tarjetaComoTexto } from '../src/modulos/pronostico/tarjeta-pronostico';

const TARJETA_FUTBOL = JSON.stringify({
  formato: 'tarjeta-v1',
  semaforo: 'verde',
  titular: 'Noche despejada para la pelota',
  interpretacion: 'Cancha seca y sin viento que moleste.',
  tendencia: null,
  consejo: 'lleven un buzo para después del partido.',
});

const DATOS_FUTBOL = {
  clima: {
    estadoCielo: 'Despejado',
    temperatura: 18.7,
    sensacionTermica: 18.9,
    probabilidadLluvia: 0,
    lluviaMm: 0,
    viento: 10.2,
    rafagas: 21.6,
    direccionViento: 'SE',
    indiceUV: 0,
    esDeDia: false,
  },
  mar: null,
  tendencia: [],
  unidades: { temperatura: '°C', lluvia: 'mm', viento: 'km/h' },
};

const TARJETA_SURF = JSON.stringify({
  formato: 'tarjeta-v1',
  semaforo: 'rojo',
  titular: 'Hay olas, pero con mucho viento',
  interpretacion: 'El viento desordena la ola.',
  tendencia: 'A las 19:00 para la lluvia y afloja el viento.',
  consejo: 'traigan neopreno.',
});

const DATOS_SURF = {
  clima: {
    estadoCielo: 'Llovizna moderada',
    temperatura: 21.1,
    sensacionTermica: 16.4,
    probabilidadLluvia: 53,
    lluviaMm: 0.5,
    viento: 25.8,
    rafagas: 36.5,
    direccionViento: 'SO',
    esDeDia: true,
  },
  mar: { olaPesimista: { altura: 1.56, periodo: 6.7, direccion: 'S' }, temperaturaAgua: 21.4 },
  tendencia: [
    { hora: '18:00', probabilidadLluvia: 39, viento: 24.6 },
    { hora: '19:00', probabilidadLluvia: 25, viento: 22.8 },
  ],
  unidades: { temperatura: '°C', viento: 'kn' },
};

describe('CU15 – Tarjeta de pronóstico', () => {
  it('FP: fútbol muestra cielo, lluvia y viento con el veredicto del semáforo', () => {
    const tarjeta = armarTarjeta(TARJETA_FUTBOL, DATOS_FUTBOL, 'Fútbol', '17:00');
    expect(tarjeta).toMatchObject({ semaforo: 'verde', veredicto: 'Sin complicaciones', conIA: true, mejorHorario: null });
    expect(tarjeta?.datos).toEqual([
      { icono: '🌙', valor: '19', unidad: '°C', etiqueta: 'Despejado' },
      { icono: '💧', valor: '0', unidad: '%', etiqueta: 'Lluvia' },
      { icono: '🌬️', valor: '10', unidad: 'km/h', etiqueta: 'Viento del SE · ráfagas 22' },
    ]);
  });

  it('FP: surf muestra olas (pesimista, un decimal para abajo), viento, lluvia y agua, y el mejor horario por hora', () => {
    const tarjeta = armarTarjeta(TARJETA_SURF, DATOS_SURF, 'Surf', '17:00');
    expect(tarjeta?.veredicto).toBe('Mejor reprogramar');
    expect(tarjeta?.datos.map((dato) => `${dato.valor} ${dato.unidad} ${dato.etiqueta}`)).toEqual([
      '1,5 m Olas del S · 7 s',
      '26 kn Viento del SO · ráfagas 37',
      '53 % Lluvia · 0,5 mm',
      '21 °C Agua · sensación 16 °C',
    ]);
    expect(tarjeta?.mejorHorario?.horas).toEqual([
      { hora: '18:00', probabilidadLluvia: 39, viento: 25, unidadViento: 'kn' },
      { hora: '19:00', probabilidadLluvia: 25, viento: 23, unidadViento: 'kn' },
    ]);
  });

  it('A: running suma la sensación térmica si difiere 2 °C o más', () => {
    const datos = { ...DATOS_SURF, mar: null, unidades: { temperatura: '°C', viento: 'km/h' } };
    const tarjeta = armarTarjeta(TARJETA_FUTBOL, datos, 'Running', '17:00');
    expect(tarjeta?.datos[0]).toEqual({
      icono: '🌧️',
      valor: '21',
      unidad: '°C',
      etiqueta: 'Llovizna moderada · sensación 16 °C',
    });
  });

  it('A: acepta datos_ambientales guardados como string JSON', () => {
    const tarjeta = armarTarjeta(TARJETA_FUTBOL, JSON.stringify(DATOS_FUTBOL), 'Fútbol', '17:00');
    expect(tarjeta?.datos).toHaveLength(3);
  });

  it('A: un informe viejo (texto suelto) no tiene tarjeta', () => {
    expect(armarTarjeta('El 16 de diciembre a las 23:00 van a tener...', DATOS_FUTBOL, 'Fútbol', '17:00')).toBeNull();
  });

  it('E: un JSON que no es tarjeta, o con semáforo inválido, no tiene tarjeta', () => {
    expect(armarTarjeta('{"hola":1}', DATOS_FUTBOL, 'Fútbol', '17:00')).toBeNull();
    expect(armarTarjeta(TARJETA_FUTBOL.replace('verde', 'violeta'), DATOS_FUTBOL, 'Fútbol', '17:00')).toBeNull();
    expect(armarTarjeta('{roto', DATOS_FUTBOL, 'Fútbol', '17:00')).toBeNull();
  });

  it('FP: la versión en texto junta titular, interpretación, tendencia y consejo', () => {
    const tarjeta = armarTarjeta(TARJETA_SURF, DATOS_SURF, 'Surf', '17:00');
    expect(tarjeta && tarjetaComoTexto(tarjeta)).toBe(
      'Hay olas, pero con mucho viento. El viento desordena la ola. A las 19:00 para la lluvia y afloja el viento. Consejo: traigan neopreno.',
    );
  });
  it('A: sin IA (tarjeta-v2 básica) solo trae semáforo, datos y avisos; los textos quedan en null', () => {
    const basica = JSON.stringify({
      formato: 'tarjeta-v2',
      semaforo: 'rojo',
      conIA: false,
      avisos: ['Ráfagas de 37 kn.'],
      titular: null,
      interpretacion: null,
      mejorHorario: null,
      consejo: null,
    });
    const tarjeta = armarTarjeta(basica, DATOS_SURF, 'Surf', '17:00');
    expect(tarjeta).toMatchObject({
      conIA: false,
      avisos: ['Ráfagas de 37 kn.'],
      titular: null,
      interpretacion: null,
      mejorHorario: null,
      consejo: null,
    });
    expect(tarjeta?.datos).toHaveLength(4);
    expect(tarjeta && tarjetaComoTexto(tarjeta)).toContain('Mejor reprogramar. Olas del S · 7 s: 1,5 m');
  });

  it('FP: con IA (tarjeta-v2) trae el mejor horario con las horas siguientes', () => {
    const conIA = JSON.stringify({
      formato: 'tarjeta-v2',
      semaforo: 'amarillo',
      conIA: true,
      avisos: [],
      titular: 'Hay olas, pero el viento las desarma',
      interpretacion: 'El SO cruza la ola en las playas que miran al sur.',
      mejorHorario: 'A las 19 afloja el viento: si la corren una hora, la disfrutan más.',
      consejo: 'traigan neopreno de 3/2, el viento enfría.',
    });
    const tarjeta = armarTarjeta(conIA, DATOS_SURF, 'Surf', '17:00');
    expect(tarjeta?.mejorHorario?.texto).toContain('A las 19');
    expect(tarjeta?.mejorHorario?.horas).toHaveLength(2);
    expect(tarjeta?.avisos).toEqual([]);
  });

  describe('Hora por hora', () => {
    const HORAS_DE_SURF = [
      { hora: '17:00', probabilidadLluvia: 53, viento: 26, unidadViento: 'kn' },
      { hora: '18:00', probabilidadLluvia: 39, viento: 25, unidadViento: 'kn' },
      { hora: '19:00', probabilidadLluvia: 25, viento: 23, unidadViento: 'kn' },
    ];

    it('FP: con un horario mejor, empieza en la hora de la actividad y mejorHorario queda igual', () => {
      const tarjeta = armarTarjeta(TARJETA_SURF, DATOS_SURF, 'Surf', '17:00');
      expect(tarjeta?.horas).toEqual(HORAS_DE_SURF);
      expect(tarjeta?.mejorHorario?.horas).toEqual(HORAS_DE_SURF.slice(1));
    });

    it('A: sin un horario mejor, las horas están igual', () => {
      const tarjeta = armarTarjeta(TARJETA_FUTBOL, DATOS_SURF, 'Surf', '17:00');
      expect(tarjeta?.mejorHorario).toBeNull();
      expect(tarjeta?.horas).toEqual(HORAS_DE_SURF);
    });

    it('A: sin IA, las horas están igual', () => {
      const basica = JSON.stringify({ formato: 'tarjeta-v2', semaforo: 'rojo', conIA: false, avisos: [] });
      expect(armarTarjeta(basica, DATOS_SURF, 'Surf', '17:00')?.horas).toEqual(HORAS_DE_SURF);
    });

    it('A: no repite la hora de la actividad si ya venía en la tendencia', () => {
      const tarjeta = armarTarjeta(TARJETA_SURF, DATOS_SURF, 'Surf', '18:00');
      expect(tarjeta?.horas.map(({ hora }) => hora)).toEqual(['18:00', '19:00']);
    });

    it('A: sin tendencia guardada, queda vacío', () => {
      expect(armarTarjeta(TARJETA_FUTBOL, DATOS_FUTBOL, 'Fútbol', '17:00')?.horas).toEqual([]);
    });
  });
});
