-- CU31: remover a un participante deja de borrar la fila. Se registra cuándo salió y el motivo (opcional), y sus invitados
-- externos quedan con esa participación, para tener el histórico.
-- fecha_salida NULL = la participación está vigente. Toda consulta de "quién participa" o de cupos filtra por eso.
ALTER TABLE participacion
  ADD COLUMN fecha_salida  TIMESTAMPTZ,
  ADD COLUMN motivo_salida VARCHAR(200),
  ADD CONSTRAINT ck_participacion_motivo_salida CHECK (motivo_salida IS NULL OR fecha_salida IS NOT NULL);

-- CU11 RN2 y CU31 RN7: no se puede estar dos veces a la vez, pero sí volver a unirse después de haber salido.
-- Cada vuelta es una fila nueva, así el histórico conserva todas las salidas.
DROP INDEX uk_participacion;
CREATE UNIQUE INDEX uk_participacion ON participacion (actividad_id, usuario_id)
  WHERE usuario_id IS NOT NULL AND fecha_salida IS NULL;
