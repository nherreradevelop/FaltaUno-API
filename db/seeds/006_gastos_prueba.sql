-- FaltaUno - datos de prueba para gastos, pagos, saldos y salida (CU11, CU12, CU23–CU26 y CU34)
-- SOLO para desarrollo local. Requiere 001_usuarios_prueba.sql y la migración 014.
-- Se puede ejecutar varias veces: borra y vuelve a crear estas actividades.
--
-- Contraseña de todas las cuentas: FaltaUno123!
--   armanelian@gmail.com (Elian) · agustina@faltauno.uy (organiza) · brunoc@faltauno.uy · camila@faltauno.uy (lleva a Tomás)
--
-- Entrando como Elian, abrir /actividades/<id>:
--   ...9600-000000000001  Iniciada: le deben $ 700 en total; no puede salir hasta quedar en cero
--   ...9600-000000000002  Programada: pagó un gasto, así que para salir primero lo tiene que resolver
--   ...9600-000000000003  Programada, no participa: al unirse ve cuánto le tocaría. Pide comprobante en cada gasto y pago

-- Primero lo que referencia a las participaciones, también lo que se haya cargado probando
DELETE FROM gasto WHERE actividad_id::text LIKE '00000000-0000-4000-9600-%';
DELETE FROM pago WHERE actividad_id::text LIKE '00000000-0000-4000-9600-%';
DELETE FROM balance WHERE actividad_id::text LIKE '00000000-0000-4000-9600-%';
DELETE FROM recalculo_gastos WHERE actividad_id::text LIKE '00000000-0000-4000-9600-%';
DELETE FROM comprobante WHERE actividad_id::text LIKE '00000000-0000-4000-9600-%';
DELETE FROM actividad WHERE id::text LIKE '00000000-0000-4000-9600-%';

INSERT INTO usuario (id, nombre, email, password_hash, proveedor_auth, verificado) VALUES
  ('00000000-0000-4000-8600-000000000001', 'Agustina Ferreira', 'agustina@faltauno.uy',
   '$2b$12$p1eNBYdiljhLSy//CAm6pea8k68xQsPGcLIj5O0Y1Xnga0pC5Wo2O', 'local', TRUE),
  ('00000000-0000-4000-8600-000000000002', 'Bruno Cabrera', 'brunoc@faltauno.uy',
   '$2b$12$p1eNBYdiljhLSy//CAm6pea8k68xQsPGcLIj5O0Y1Xnga0pC5Wo2O', 'local', TRUE),
  ('00000000-0000-4000-8600-000000000003', 'Camila Duarte', 'camila@faltauno.uy',
   '$2b$12$p1eNBYdiljhLSy//CAm6pea8k68xQsPGcLIj5O0Y1Xnga0pC5Wo2O', 'local', TRUE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO actividad (id, organizador_id, deporte_id, nombre, descripcion, fecha_hora_inicio, cupo_maximo, nivel,
                       destino_direccion, destino_lat, destino_lng, departamento, estado, comprobante_obligatorio)
VALUES
  ('00000000-0000-4000-9600-000000000001', '00000000-0000-4000-8600-000000000001',
   (SELECT id FROM deporte WHERE nombre = 'Trekking'), 'Trekking al Cerro Arequita',
   'Subida tranquila con parada en el mirador. Llevar agua y abrigo.', now() - interval '6 days', 8, 'principiante',
   'Cerro Arequita', -34.290000, -55.260000, 'Lavalleja', 'iniciada', FALSE),
  ('00000000-0000-4000-9600-000000000002', '00000000-0000-4000-8600-000000000001',
   (SELECT id FROM deporte WHERE nombre = 'Trekking'), 'Caminata por la sierra de las Ánimas',
   'Salimos temprano y almorzamos arriba.', now() + interval '5 days', 8, 'intermedio',
   'Sierra de las Ánimas', -34.750000, -55.310000, 'Maldonado', 'programada', FALSE),
  ('00000000-0000-4000-9600-000000000003', '00000000-0000-4000-8600-000000000001',
   (SELECT id FROM deporte WHERE nombre = 'Surf'), 'Surf en La Paloma',
   'Las tablas ya están reservadas.', now() + interval '9 days', 6, 'principiante',
   'Playa La Aguada, Rocha', -34.655000, -54.158000, 'Rocha', 'programada', TRUE);

-- Participación: ...96A0-<usuario><actividad>, para poder nombrarlas más abajo
CREATE TEMP TABLE participante_de_prueba ON COMMIT PRESERVE ROWS AS
SELECT ('00000000-0000-4000-96a0-00000000' || quien || actividad)::uuid AS id,
       ('00000000-0000-4000-9600-0000000000' || actividad)::uuid AS actividad_id, usuario_id::uuid, quien, actividad
FROM (VALUES
  ('00', '00000000-0000-4000-8000-000000000001'), -- Elian
  ('01', '00000000-0000-4000-8600-000000000001'), -- Agustina
  ('02', '00000000-0000-4000-8600-000000000002'), -- Bruno
  ('03', '00000000-0000-4000-8600-000000000003')  -- Camila
) AS personas (quien, usuario_id)
CROSS JOIN (VALUES ('01'), ('02'), ('03')) AS actividades (actividad)
WHERE NOT (actividad = '03' AND quien IN ('00', '03'));

INSERT INTO participacion (id, actividad_id, usuario_id, es_organizador, fecha_union)
SELECT id, actividad_id, usuario_id, quien = '01', now() - interval '10 days' FROM participante_de_prueba;

INSERT INTO invitado_externo (id, participacion_id, nombre)
SELECT ('00000000-0000-4000-96b0-00000000' || quien || actividad)::uuid, id, 'Tomás'
FROM participante_de_prueba WHERE quien = '03';

-- Gastos entre todos: (actividad, número, quién pagó, concepto, monto, hace cuántos días)
INSERT INTO gasto (id, actividad_id, registrado_por_id, pagado_por_id, concepto, monto, para_todos, fecha_registro)
SELECT ('00000000-0000-4000-96c0-00000000' || g.numero || g.actividad)::uuid, p.actividad_id, p.id, p.id, g.concepto, g.monto, TRUE,
       now() - g.hace
FROM (VALUES
  ('01', '01', '00', 'Nafta', 2500, interval '7 days'),
  ('01', '02', '01', 'Entradas al cerro', 1000, interval '6 days'),
  ('01', '03', '02', 'Almuerzo', 3500, interval '6 days' - interval '3 hours'),
  ('02', '01', '01', 'Alquiler de camioneta', 4000, interval '2 days'),
  ('02', '02', '00', 'Agua y fruta', 600, interval '1 day'),
  ('03', '01', '01', 'Reserva de tablas', 1800, interval '1 day')
) AS g (actividad, numero, pagador, concepto, monto, hace)
JOIN participante_de_prueba p ON p.actividad = g.actividad AND p.quien = g.pagador;

-- Partes iguales entre participantes e invitados (los montos elegidos dividen justo)
WITH persona AS (
  SELECT actividad_id, id AS participacion_id, NULL::uuid AS invitado_id FROM participante_de_prueba
  UNION ALL
  SELECT p.actividad_id, p.id, i.id FROM participante_de_prueba p JOIN invitado_externo i ON i.participacion_id = p.id
)
INSERT INTO parte_gasto (gasto_id, participacion_id, invitado_externo_id, monto)
SELECT g.id, persona.participacion_id, persona.invitado_id,
       g.monto / count(*) OVER (PARTITION BY g.id)
FROM gasto g JOIN persona ON persona.actividad_id = g.actividad_id
WHERE g.id::text LIKE '00000000-0000-4000-96c0-%';

INSERT INTO pago (actividad_id, pagador_id, receptor_id, registrado_por_id, monto, fecha_registro)
SELECT camila.actividad_id, camila.id, elian.id, camila.id, 400, now() - interval '5 days'
FROM participante_de_prueba camila
JOIN participante_de_prueba elian ON elian.actividad = camila.actividad AND elian.quien = '00'
WHERE camila.quien = '03' AND camila.actividad = '01';

-- Saldos: lo que cada uno le debe a cada otro, menos lo que ya se pagaron
WITH deuda AS (
  SELECT g.actividad_id, pg.participacion_id AS deudor, g.pagado_por_id AS acreedor, pg.monto
  FROM parte_gasto pg JOIN gasto g ON g.id = pg.gasto_id
  WHERE g.id::text LIKE '00000000-0000-4000-96c0-%' AND pg.participacion_id <> g.pagado_por_id
  UNION ALL
  SELECT actividad_id, pagador_id, receptor_id, -monto FROM pago WHERE actividad_id::text LIKE '00000000-0000-4000-9600-%'
), entre_dos AS (
  SELECT actividad_id, least(deudor, acreedor) AS uno, greatest(deudor, acreedor) AS otro,
         sum(CASE WHEN deudor < acreedor THEN monto ELSE -monto END) AS neto
  FROM deuda GROUP BY 1, 2, 3
)
INSERT INTO balance (actividad_id, deudor_id, acreedor_id, monto)
SELECT actividad_id, CASE WHEN neto > 0 THEN uno ELSE otro END, CASE WHEN neto > 0 THEN otro ELSE uno END, abs(neto)
FROM entre_dos WHERE neto <> 0;

DROP TABLE participante_de_prueba;
