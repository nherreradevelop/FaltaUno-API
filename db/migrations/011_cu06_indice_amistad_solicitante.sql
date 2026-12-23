-- CU06 A4: las solicitudes enviadas y la lista de amigos se buscan por solicitante.
-- uk_amistad_par (LEAST/GREATEST) sirve para buscar un par, pero no para filtrar por un solo usuario,
-- e ix_amistad_destinatario solo cubre las recibidas.
CREATE INDEX ix_amistad_solicitante ON amistad (solicitante_id);
