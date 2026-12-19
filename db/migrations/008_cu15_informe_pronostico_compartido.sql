-- CU15: el informe de pronóstico se comparte entre actividades de la misma zona, fecha, franja y deporte,
-- para no correr el agente de IA dos veces con el mismo pronóstico.
-- La zona es la celda del modelo de Open-Meteo: latitude/longitude que devuelve la API
-- (pedida con cell_selection=nearest y elevation=nan), redondeadas a 3 decimales.
-- Antes: un informe por actividad (informe_pronostico.actividad_id). Ahora: actividad.informe_pronostico_id.

-- 1. La actividad apunta al informe
ALTER TABLE actividad
  ADD COLUMN informe_pronostico_id UUID REFERENCES informe_pronostico(id) ON DELETE SET NULL;
CREATE INDEX ix_actividad_informe_pronostico ON actividad (informe_pronostico_id);

UPDATE actividad a
SET informe_pronostico_id = ip.id
FROM informe_pronostico ip
WHERE ip.actividad_id = a.id;

-- 2. Columnas de la clave de caché (primero nulables, para completar los informes existentes)
ALTER TABLE informe_pronostico
  ADD COLUMN deporte_id      INTEGER REFERENCES deporte(id),
  ADD COLUMN modelo          VARCHAR(40),
  ADD COLUMN zona_lat        NUMERIC(7, 3),
  ADD COLUMN zona_lng        NUMERIC(7, 3),
  ADD COLUMN franja          VARCHAR(10) CHECK (franja IN ('manana', 'tarde', 'noche')),
  ADD COLUMN hash_pronostico VARCHAR(64);

-- Informes existentes (datos de prueba): se completan con los datos de su actividad
UPDATE informe_pronostico ip
SET deporte_id      = a.deporte_id,
    modelo          = 'prueba',
    zona_lat        = round(a.destino_lat, 3),
    zona_lng        = round(a.destino_lng, 3),
    franja          = CASE
                        WHEN extract(hour FROM a.fecha_hora_inicio AT TIME ZONE 'America/Montevideo') < 12 THEN 'manana'
                        WHEN extract(hour FROM a.fecha_hora_inicio AT TIME ZONE 'America/Montevideo') < 19 THEN 'tarde'
                        ELSE 'noche'
                      END,
    hash_pronostico = 'prueba'
FROM actividad a
WHERE a.id = ip.actividad_id;

-- Un informe sin actividad no tiene de dónde sacar la clave
DELETE FROM informe_pronostico WHERE deporte_id IS NULL;

ALTER TABLE informe_pronostico
  ALTER COLUMN deporte_id      SET NOT NULL,
  ALTER COLUMN modelo          SET NOT NULL,
  ALTER COLUMN zona_lat        SET NOT NULL,
  ALTER COLUMN zona_lng        SET NOT NULL,
  ALTER COLUMN franja          SET NOT NULL,
  ALTER COLUMN hash_pronostico SET NOT NULL;

-- 3. Un informe por combinación. Si el pronóstico cambia, se actualiza la misma fila (cambia el hash).
ALTER TABLE informe_pronostico
  ADD CONSTRAINT uk_informe_pronostico_clave UNIQUE (modelo, zona_lat, zona_lng, fecha, franja, deporte_id);

-- 4. El informe deja de pertenecer a una actividad; nivel_recomendado no se usa
ALTER TABLE informe_pronostico
  DROP COLUMN actividad_id,
  DROP COLUMN nivel_recomendado;

COMMENT ON COLUMN informe_pronostico.zona IS 'Nombre legible de la zona (ej. La Paloma). La clave es modelo + zona_lat + zona_lng.';
