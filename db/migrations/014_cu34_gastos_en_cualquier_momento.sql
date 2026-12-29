-- CU10 V3, CU11 V4, CU12 V2, CU23–CU26 V2, CU31 V2 y CU34 V2: gastos en cualquier momento, reparto entre todos,
-- comprobantes y recálculo cuando cambia quiénes participan. Solo agrega columnas y tablas.
BEGIN;

-- CU10 RN12: el organizador puede exigir comprobante en los gastos y pagos.
ALTER TABLE actividad ADD COLUMN comprobante_obligatorio BOOLEAN NOT NULL DEFAULT FALSE;

-- CU23 RN8: "Todos los participantes" se vuelve a dividir solo. Los gastos anteriores quedan como personas elegidas.
ALTER TABLE gasto ADD COLUMN para_todos BOOLEAN NOT NULL DEFAULT FALSE;

-- CU23 RN11 y CU26 RN8: el archivo se guarda en la base y solo se entrega por la API, que verifica quién puede verlo.
CREATE TABLE comprobante (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actividad_id     UUID        NOT NULL REFERENCES actividad(id) ON DELETE CASCADE,
  participacion_id UUID        NOT NULL REFERENCES participacion(id),
  tipo             VARCHAR(30) NOT NULL CHECK (tipo IN ('image/jpeg', 'image/png', 'application/pdf')),
  contenido        BYTEA       NOT NULL,
  fecha            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_comprobante_participacion ON comprobante (participacion_id, fecha);

ALTER TABLE gasto ADD COLUMN comprobante_id UUID REFERENCES comprobante(id);
ALTER TABLE pago ADD COLUMN comprobante_id UUID REFERENCES comprobante(id);
-- Un comprobante pertenece a un solo gasto o pago
CREATE UNIQUE INDEX uk_gasto_comprobante ON gasto (comprobante_id) WHERE comprobante_id IS NOT NULL;
CREATE UNIQUE INDEX uk_pago_comprobante ON pago (comprobante_id) WHERE comprobante_id IS NOT NULL;

-- CU23 RN12: cada recálculo por cambio de participantes queda como un movimiento visible.
CREATE TABLE recalculo_gastos (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actividad_id     UUID        NOT NULL REFERENCES actividad(id) ON DELETE CASCADE,
  participacion_id UUID        NOT NULL REFERENCES participacion(id) ON DELETE CASCADE,
  motivo           VARCHAR(10) NOT NULL CHECK (motivo IN ('union', 'salida', 'remocion')),
  gastos_afectados INTEGER     NOT NULL CHECK (gastos_afectados > 0),
  fecha            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_recalculo_gastos_actividad ON recalculo_gastos (actividad_id, fecha DESC, id DESC);

-- Igual que en la 007: los clientes no acceden a estas tablas mediante PostgREST.
DO $$
DECLARE tabla TEXT; rol TEXT;
BEGIN
  FOREACH tabla IN ARRAY ARRAY['comprobante','recalculo_gastos']
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY',current_schema(),tabla);
    EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM PUBLIC',current_schema(),tabla);
    FOREACH rol IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=rol) THEN
        EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM %I',current_schema(),tabla,rol);
      END IF;
    END LOOP;
  END LOOP;
END $$;
COMMIT;
