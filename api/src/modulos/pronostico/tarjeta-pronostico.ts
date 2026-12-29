/**
 * CU15: tarjeta de pronóstico que se muestra en el detalle de la actividad.
 * El workflow P de n8n guarda en informe_pronostico.resumen un JSON con formato "tarjeta-v2": semáforo y, si la IA
 * respondió, titular, interpretación, mejor horario y consejo; si no, solo avisos objetivos ("tarjeta-v1" se sigue
 * leyendo).
 * Acá se le suman los recuadros de datos según el deporte, armados desde datos_ambientales, para que web y mobile
 * solo la dibujen. Los informes viejos (texto suelto) no tienen tarjeta: los clientes muestran el resumen como antes.
 */

export type ColorSemaforo = 'verde' | 'amarillo' | 'rojo';

export interface DatoDestacado {
  /** Emoji decorativo; el texto de la etiqueta ya dice qué dato es. */
  icono: string;
  valor: string;
  unidad: string;
  etiqueta: string;
}

export interface HoraDeTendencia {
  hora: string;
  probabilidadLluvia: number;
  viento: number;
  unidadViento: string;
}

export interface TarjetaPronostico {
  semaforo: ColorSemaforo;
  /** Texto del semáforo, para que el color nunca sea la única señal. */
  veredicto: string;
  /** false si la generó el respaldo sin IA: entonces titular, interpretación, mejor horario y consejo son null. */
  conIA: boolean;
  titular: string | null;
  datos: DatoDestacado[];
  /** Solo sin IA: avisos objetivos con los datos crudos (ráfagas, UV, lluvia...). */
  avisos: string[];
  interpretacion: string | null;
  /** La hora de la actividad y las siguientes, haya o no un horario mejor. Vacío si el informe no las guardó. */
  horas: HoraDeTendencia[];
  /** null si a la hora elegida ya está bien o no mejora en las próximas horas. */
  mejorHorario: { texto: string; horas: HoraDeTendencia[] } | null;
  consejo: string | null;
}

export const VEREDICTOS: Record<ColorSemaforo, string> = {
  verde: 'Sin complicaciones',
  amarillo: 'Con precaución',
  rojo: 'Mejor reprogramar',
};

const FORMATOS_TARJETA = ['tarjeta-v1', 'tarjeta-v2'];
const MAXIMO_DE_DATOS = 4;
/** Las ráfagas se mencionan solo si superan en 10 o más al viento promedio (mismo criterio que el prompt). */
const DIFERENCIA_RAFAGAS = 10;
/** La sensación térmica se muestra solo si difiere 2 °C o más de la temperatura. */
const DIFERENCIA_SENSACION = 2;
const UV_ALTO = 6;

interface Clima {
  estadoCielo?: string;
  temperatura?: number;
  sensacionTermica?: number;
  probabilidadLluvia?: number;
  lluviaMm?: number;
  viento?: number;
  rafagas?: number;
  direccionViento?: string;
  indiceUV?: number;
  esDeDia?: boolean;
}

interface Mar {
  olaPesimista?: { altura?: number; periodo?: number; direccion?: string } | null;
  temperaturaAgua?: number;
}

interface DatosAmbientales {
  clima?: Clima;
  mar?: Mar | null;
  tendencia?: { hora?: string; probabilidadLluvia?: number; viento?: number }[];
  unidades?: { temperatura?: string; viento?: string };
}

interface TextosDeTarjeta {
  semaforo: ColorSemaforo;
  conIA: boolean;
  avisos: string[];
  titular: string | null;
  interpretacion: string | null;
  mejorHorario: string | null;
  consejo: string | null;
}

/**
 * Arma la tarjeta; null si el resumen es un informe viejo (texto suelto) o un JSON que no es una tarjeta.
 * `horaActividad` ("08:00", en punto y en hora de Uruguay) es la hora a la que corresponden los datos de `clima`.
 */
export function armarTarjeta(
  resumen: string,
  datosAmbientales: unknown,
  deporte: string,
  horaActividad: string,
): TarjetaPronostico | null {
  const textos = leerTextos(resumen);
  if (textos === null) return null;

  const datos = aDatosAmbientales(datosAmbientales);
  const mejorHorario = textos.mejorHorario === null ? null : { texto: textos.mejorHorario, horas: horasDeTendencia(datos) };
  return {
    semaforo: textos.semaforo,
    veredicto: VEREDICTOS[textos.semaforo],
    conIA: textos.conIA,
    titular: textos.titular,
    datos: datosDestacados(datos, deporte),
    avisos: textos.avisos,
    interpretacion: textos.interpretacion,
    horas: horasDelPronostico(datos, horaActividad),
    mejorHorario,
    consejo: textos.consejo,
  };
}

/** Versión en texto de la tarjeta, para los clientes que todavía muestran solo `resumen`. */
export function tarjetaComoTexto(tarjeta: TarjetaPronostico): string {
  const partes: string[] = [];
  if (tarjeta.titular !== null) partes.push(`${tarjeta.titular}.`);
  if (tarjeta.interpretacion !== null) partes.push(tarjeta.interpretacion);
  if (tarjeta.mejorHorario !== null) partes.push(tarjeta.mejorHorario.texto);
  if (tarjeta.consejo !== null) partes.push(`Consejo: ${tarjeta.consejo}`);
  if (partes.length === 0) {
    const datos = tarjeta.datos.map((dato) => `${dato.etiqueta}: ${dato.valor} ${dato.unidad}`.trim());
    partes.push(`${tarjeta.veredicto}. ${[...datos, ...tarjeta.avisos].join('. ')}`);
  }
  return partes.join(' ');
}

function leerTextos(resumen: string): TextosDeTarjeta | null {
  if (!resumen.trimStart().startsWith('{')) return null;
  let valor: unknown;
  try {
    valor = JSON.parse(resumen);
  } catch {
    return null;
  }
  if (typeof valor !== 'object' || valor === null) return null;
  const o = valor as Record<string, unknown>;
  if (typeof o.formato !== 'string' || !FORMATOS_TARJETA.includes(o.formato) || !esColorSemaforo(o.semaforo)) return null;

  const titular = textoONull(o.titular);
  const interpretacion = textoONull(o.interpretacion);
  const consejo = textoONull(o.consejo);
  // Con IA vienen los tres textos; si falta alguno, se trata como tarjeta básica (sin textos a medias)
  const conIA = o.conIA !== false && titular !== null && interpretacion !== null && consejo !== null;
  // v1 llamaba "tendencia" a lo que en v2 es "mejorHorario"
  const mejorHorario = textoONull(o.mejorHorario ?? o.tendencia);
  return {
    semaforo: o.semaforo,
    conIA,
    avisos: Array.isArray(o.avisos) ? o.avisos.filter(esTexto) : [],
    titular: conIA ? titular : null,
    interpretacion: conIA ? interpretacion : null,
    mejorHorario: conIA ? mejorHorario : null,
    consejo: conIA ? consejo : null,
  };
}

function textoONull(valor: unknown): string | null {
  return esTexto(valor) ? valor : null;
}

function esColorSemaforo(valor: unknown): valor is ColorSemaforo {
  return valor === 'verde' || valor === 'amarillo' || valor === 'rojo';
}

function esTexto(valor: unknown): valor is string {
  return typeof valor === 'string' && valor.trim().length > 0;
}

/** datos_ambientales puede venir como objeto o como string con JSON (el fallback de Supabase lo guardaba así). */
function aDatosAmbientales(valor: unknown): DatosAmbientales {
  if (typeof valor === 'string') {
    try {
      return aDatosAmbientales(JSON.parse(valor));
    } catch {
      return {};
    }
  }
  return typeof valor === 'object' && valor !== null ? (valor as DatosAmbientales) : {};
}

/** La tendencia guardada empieza en la hora siguiente: se le antepone la de la actividad, que está en `clima`. */
function horasDelPronostico(datos: DatosAmbientales, horaActividad: string): HoraDeTendencia[] {
  const horas = horasDeTendencia(datos);
  const yaEstaLaDeLaActividad = horas.some(({ hora }) => hora === horaActividad);
  const { probabilidadLluvia, viento } = datos.clima ?? {};
  if (horas.length === 0 || yaEstaLaDeLaActividad || probabilidadLluvia === undefined || viento === undefined) return horas;
  const horaDeLaActividad: HoraDeTendencia = {
    hora: horaActividad,
    probabilidadLluvia: Math.round(probabilidadLluvia),
    viento: Math.round(viento),
    unidadViento: datos.unidades?.viento ?? 'km/h',
  };
  return [horaDeLaActividad, ...horas];
}

function horasDeTendencia(datos: DatosAmbientales): HoraDeTendencia[] {
  const unidadViento = datos.unidades?.viento ?? 'km/h';
  const horas: HoraDeTendencia[] = [];
  for (const t of datos.tendencia ?? []) {
    if (t.hora === undefined || t.probabilidadLluvia === undefined || t.viento === undefined) continue;
    horas.push({
      hora: t.hora.slice(0, 5),
      probabilidadLluvia: Math.round(t.probabilidadLluvia),
      viento: Math.round(t.viento),
      unidadViento,
    });
  }
  return horas;
}

/** Recuadros según el deporte: en surf manda el mar; en el resto, cielo, lluvia y viento. */
function datosDestacados(datos: DatosAmbientales, deporte: string): DatoDestacado[] {
  const clima = datos.clima ?? {};
  const unidadTemperatura = datos.unidades?.temperatura ?? '°C';
  const unidadViento = datos.unidades?.viento ?? 'km/h';
  const tipo = tipoDeDeporte(deporte);
  const recuadros: (DatoDestacado | null)[] = [];

  if (tipo === 'surf') {
    recuadros.push(datoOlas(datos.mar ?? null));
    recuadros.push(datoViento(clima, unidadViento));
    recuadros.push(datoLluvia(clima));
    recuadros.push(datoAgua(datos.mar ?? null, clima, unidadTemperatura));
  } else {
    recuadros.push(datoCielo(clima, unidadTemperatura, tipo === 'resistencia'));
    recuadros.push(datoLluvia(clima));
    recuadros.push(datoViento(clima, unidadViento));
    if (tipo === 'resistencia') recuadros.push(datoUV(clima));
  }

  return recuadros.filter((dato): dato is DatoDestacado => dato !== null).slice(0, MAXIMO_DE_DATOS);
}

type TipoDeDeporte = 'surf' | 'resistencia' | 'cancha';

function tipoDeDeporte(deporte: string): TipoDeDeporte {
  const nombre = deporte.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (nombre.includes('surf')) return 'surf';
  if (nombre.includes('running') || nombre.includes('trekking') || nombre.includes('ciclismo')) return 'resistencia';
  return 'cancha';
}

function datoCielo(clima: Clima, unidad: string, conSensacion: boolean): DatoDestacado | null {
  if (clima.temperatura === undefined) return null;
  let etiqueta = clima.estadoCielo ?? 'Temperatura';
  const sensacion = clima.sensacionTermica;
  if (conSensacion && sensacion !== undefined && Math.abs(sensacion - clima.temperatura) >= DIFERENCIA_SENSACION) {
    etiqueta += ` · sensación ${formatear(sensacion)} ${unidad}`;
  }
  return { icono: iconoDelCielo(clima), valor: formatear(clima.temperatura), unidad, etiqueta };
}

function iconoDelCielo(clima: Clima): string {
  const estado = (clima.estadoCielo ?? '').toLowerCase();
  if (estado.includes('tormenta')) return '⛈️';
  if (estado.includes('lluvia') || estado.includes('llovizna') || estado.includes('chaparr')) return '🌧️';
  if (estado.includes('niebla')) return '🌫️';
  if (estado.includes('nublado') || estado.includes('cubierto')) return '☁️';
  if (estado.includes('parcial') || estado.includes('algo')) return '⛅';
  return clima.esDeDia === false ? '🌙' : '☀️';
}

function datoLluvia(clima: Clima): DatoDestacado | null {
  if (clima.probabilidadLluvia === undefined) return null;
  const etiqueta = clima.lluviaMm !== undefined && clima.lluviaMm > 0 ? `Lluvia · ${formatear(clima.lluviaMm, 1)} mm` : 'Lluvia';
  return { icono: '💧', valor: formatear(clima.probabilidadLluvia), unidad: '%', etiqueta };
}

function datoViento(clima: Clima, unidad: string): DatoDestacado | null {
  if (clima.viento === undefined) return null;
  let etiqueta = clima.direccionViento ? `Viento del ${clima.direccionViento}` : 'Viento';
  if (clima.rafagas !== undefined && clima.rafagas - clima.viento >= DIFERENCIA_RAFAGAS) {
    etiqueta += ` · ráfagas ${formatear(clima.rafagas)}`;
  }
  return { icono: '🌬️', valor: formatear(clima.viento), unidad, etiqueta };
}

function datoUV(clima: Clima): DatoDestacado | null {
  if (!clima.esDeDia || clima.indiceUV === undefined || clima.indiceUV < UV_ALTO) return null;
  return { icono: '🔆', valor: formatear(clima.indiceUV), unidad: '', etiqueta: 'Índice UV alto' };
}

function datoOlas(mar: Mar | null): DatoDestacado | null {
  const ola = mar?.olaPesimista;
  if (!ola || ola.altura === undefined) return null;
  // Pesimista: un decimal redondeado para abajo (mismo criterio que el prompt)
  const altura = Math.floor(ola.altura * 10) / 10;
  const partes = [ola.direccion ? `Olas del ${ola.direccion}` : 'Olas'];
  if (ola.periodo !== undefined) partes.push(`${formatear(ola.periodo)} s`);
  return { icono: '🌊', valor: formatear(altura, 1), unidad: 'm', etiqueta: partes.join(' · ') };
}

function datoAgua(mar: Mar | null, clima: Clima, unidad: string): DatoDestacado | null {
  if (!mar || mar.temperaturaAgua === undefined) return null;
  let etiqueta = 'Agua';
  if (clima.sensacionTermica !== undefined) etiqueta += ` · sensación ${formatear(clima.sensacionTermica)} ${unidad}`;
  return { icono: '🌡️', valor: formatear(mar.temperaturaAgua), unidad, etiqueta };
}

/** Formato rioplatense: coma decimal, sin ceros de más. */
function formatear(valor: number, decimales = 0): string {
  const redondeado = Number(valor.toFixed(decimales));
  return String(redondeado).replace('.', ',');
}
