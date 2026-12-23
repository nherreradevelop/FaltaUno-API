-- CU30 RN1 y RN5: búsqueda de usuarios por parte del nombre, sin mayúsculas ni tildes.
-- El índice por trigramas permite buscar "contiene" (LIKE '%texto%') sin recorrer toda la tabla.
-- WITH SCHEMA public: igual que unaccent, así f_normalizar y el índice encuentran sus funciones.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

CREATE INDEX ix_usuario_nombre_trgm ON usuario USING gin (f_normalizar(nombre) public.gin_trgm_ops);
