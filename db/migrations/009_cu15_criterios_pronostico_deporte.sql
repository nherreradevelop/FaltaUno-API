-- CU15: criterios de pronóstico por deporte.
-- Los umbrales (JSON) los usan el semáforo, el informe sin IA y el prompt del workflow P de n8n;
-- la guía (texto) se inyecta en el prompt solo para el deporte de la actividad.
-- informe_pronostico.guia_version registra con qué versión de la guía se generó cada informe.
-- Los valores iniciales salen del feedback de ciclistas y de criterios propuestos para el resto (validar con usuarios).
alter table public.deporte
  add column if not exists umbrales jsonb,
  add column if not exists guia_pronostico text,
  add column if not exists guia_version int not null default 1,
  add column if not exists duracion_default_min int,
  add column if not exists unidad_viento text not null default 'kmh';
alter table public.deporte drop constraint if exists deporte_unidad_viento_check;
alter table public.deporte add constraint deporte_unidad_viento_check check (unidad_viento in ('kmh','kn'));
alter table public.informe_pronostico add column if not exists guia_version int;

update public.deporte d set umbrales=v.u::jsonb, duracion_default_min=v.dur, unidad_viento=v.uv, guia_pronostico=v.g from (values
('Surf', '{"rafagas":{"amarillo":22,"rojo":30},"tormenta":"rojo","lluvia":"no_afecta"}', 120, 'kn', $g$- La lluvia sola no impide surfear. Si el lugar está en el estuario del Río de la Plata (Montevideo o Canelones), la ola tiene menos fuerza que una de océano con la misma altura y período. Las playas de Uruguay miran al sur o al este:
  · Swell: del S, SE o E entra; del N, NO u O no llega. El del S entra de frente en las que miran al sur; el del E, en las que miran al este; el del SE, en las dos.
  · Viento en playa que mira al sur: del N offshore, del S onshore, del E u O lateral. En playa que mira al este: del O offshore, del E onshore, del N o S lateral.
  · En interpretacion, recomendá la orientación de playa: primero donde el swell entra de frente; si empata, offshore antes que lateral y lateral antes que onshore. Si el swell no entra en ninguna, decilo.
  · Si viene el nivel del mar por hora, mencioná si la marea sube o baja cuando cambie la recomendación.
- Si viene la temperatura del agua, recomendá el neopreno: 22 °C o más, lycra o shorty; de 18 a 21 °C, 3/2; de 14 a 17 °C, 4/3; menos de 14 °C, 4/3 o 5/4 con botitas.$g$),
('Trekking', '{"viento_medio":{"amarillo":35,"rojo":50},"rafagas":{"amarillo":50,"rojo":70},"lluvia_prob":{"amarillo":50},"lluvia_mm":{"amarillo":1,"rojo":5},"lluvia_24h_mm":{"amarillo":20},"humedad_suelo":{"amarillo":0.3},"sensacion_calor":{"amarillo":28,"rojo":33},"sensacion_frio":{"amarillo":8},"visibilidad_km":{"amarillo":5},"tormenta":"rojo"}', 240, 'kmh', $g$- La vuelta tiene que ser antes del atardecer, con margen: si no da, decilo.
- Lluvia (también la de horas previas) o humedad del suelo mayor a 0,3: senderos embarrados y bajadas resbalosas. 20 mm o más en las 24 h previas: arroyos crecidos en los cruces.
- Tormenta: en cerros y lomas abiertas el riesgo por rayos es mayor.
- En las cumbres el viento sopla más fuerte que el pronosticado.
- Visibilidad de menos de 5 km: cuidado con perder el sendero.
- Con calor: salir temprano, mucha agua y gorro.$g$),
('Ciclismo', '{"viento_medio":{"amarillo":20,"rojo":30},"rafagas":{"amarillo":35,"rojo":45},"lluvia_prob":{"amarillo":30,"rojo":60},"lluvia_mm":{"rojo":0.5},"lluvia_previa":{"horas":2,"mm_amarillo":0.5},"sensacion_calor":{"amarillo":28,"rojo":33},"sensacion_frio":{"amarillo":8},"visibilidad_km":{"amarillo":5},"tormenta":"rojo"}', 180, 'kmh', $g$- Para el grupo, viento medio de más de 30 km/h o lluvia durante la salida es motivo para suspender: decilo claro, sin suavizarlo. De 20 a 30 km/h se puede, pero cuesta.
- Viento respecto al recorrido (si viene el rumbo o viento_ida/viento_vuelta): de frente a la ida y de cola a la vuelta es lo mejor, porque lo duro se hace con piernas frescas. De cola a la ida y de frente a la vuelta, avisá que guarden energía para volver. De costado: cuidado con las ráfagas en tramos abiertos y al pasar camiones; ir a rueda ayuda.
- Salidas de más de 2 h: mirá la sensación térmica de la última hora, no la de la salida. Con 25 °C o más al final, líquidos con sales y carbohidratos desde la primera hora, y aprovechar las paradas para recargar.
- Lluvia en las 2 h previas aunque haya parado: la ruta sigue mojada, el frenado es más largo y la pintura y las tapas resbalan.
- Si salen antes del amanecer o vuelven después del atardecer: luces delantera y trasera.
- Visibilidad de menos de 5 km (niebla, común al amanecer en la costa): luces encendidas aunque sea de día.$g$),
('Básquetbol', '{"viento_medio":{"amarillo":20,"rojo":30},"rafagas":{"amarillo":30,"rojo":45},"lluvia_mm":{"rojo":0.1},"lluvia_previa":{"horas":2,"mm_rojo":1},"sensacion_calor":{"amarillo":28,"rojo":33},"sensacion_frio":{"amarillo":8},"tormenta":"rojo","techado_ignora_clima":true}', 90, 'kmh', $g$- En cancha abierta, cualquier lluvia (también la de las 2 h previas) deja el piso pintado muy resbaloso; sin sol tarda más de 1 h en secarse.
- Ráfagas desde 30 km/h cambian el tiro de tres y el tiro libre.
- Con sol fuerte y calor, el piso de hormigón irradia calor: mejor más tarde.$g$),
('Vóley playa', '{"viento_medio":{"amarillo":15,"rojo":25},"rafagas":{"amarillo":25,"rojo":40},"lluvia_mm":{"amarillo":1},"sensacion_calor":{"amarillo":30,"rojo":35},"sensacion_frio":{"amarillo":8},"tormenta":"rojo"}', 120, 'kmh', $g$- El viento cambia el saque y la pelota alta desde 15 km/h; con ráfagas de 25 km/h o más, el juego se vuelve lotería. Recordá que se cambia de lado para compensar.
- Con sol, 28 °C o más y cerca del mediodía, la arena quema: mejor antes de las 11 o después de las 17, o con medias de arena.
- La lluvia deja la arena más firme; lo que molesta es la pelota mojada, que pesa y resbala en el armado.
- En la playa el UV pega doble por el reflejo de la arena.$g$),
('Fútbol', '{"viento_medio":{"amarillo":30,"rojo":45},"rafagas":{"amarillo":40,"rojo":60},"lluvia_mm":{"amarillo":2,"rojo":8},"sensacion_calor":{"amarillo":28,"rojo":33},"sensacion_frio":{"amarillo":8},"tormenta":"rojo","techado_ignora_clima":true}', 60, 'kmh', $g$- Lluvia (también la de las horas previas): pasto natural = cancha pesada y embarrada, botines con tapones; sintético = cancha rápida y resbalosa, multitapones. Si no viene la superficie, hablá de "cancha".
- Ráfagas: desvían la pelota larga, los centros y los saques del arquero; el que tenga el viento a favor que lo aproveche en ese tiempo.
- Con calor: pausa para hidratarse a mitad de cada tiempo.$g$),
('Running', '{"viento_medio":{"amarillo":30,"rojo":45},"rafagas":{"amarillo":45,"rojo":60},"lluvia_mm":{"amarillo":5},"sensacion_calor":{"amarillo":24,"rojo":30},"punto_rocio":{"amarillo":20,"rojo":24},"sensacion_frio":{"amarillo":5},"tormenta":"rojo"}', 60, 'kmh', $g$- La sensación térmica pesa más que en otros deportes: desde 24 °C conviene bajar el ritmo y buscar sombra.
- Si viene el punto de rocío: hasta 15 °C cómodo; desde 20 °C se siente pesado; desde 24 °C el cuerpo casi no se enfría, bajar bastante el ritmo.
- La lluvia leve no impide correr: no recomiendes reprogramar por una llovizna. Sí con tormenta, o lluvia fuerte con viento y frío.
- Con frío, vestirse como si hiciera unos 10 °C más; guantes si la sensación térmica baja de 5 °C.
- Si viene el rumbo: salir contra el viento y volver con el viento a favor.
- Con lluvia o calor húmedo, ropa técnica: el algodón mojado roza.$g$)
) AS v(nombre, u, dur, uv, g) WHERE d.nombre = v.nombre;
