-- Icono de cada deporte para la web. Guarda una clave (no el SVG): la web la traduce a su ícono.
-- Un deporte nuevo sin icono (NULL) muestra el ícono genérico, así que agregar un deporte no requiere cambios de código en la API.
alter table public.deporte add column if not exists icono text;

update public.deporte set icono = case nombre
  when 'Surf' then 'surf'
  when 'Trekking' then 'trekking'
  when 'Ciclismo' then 'ciclismo'
  when 'Básquetbol' then 'basquet'
  when 'Vóley playa' then 'voley'
  when 'Fútbol' then 'futbol'
  when 'Running' then 'running'
  else icono end
where nombre in ('Surf', 'Trekking', 'Ciclismo', 'Básquetbol', 'Vóley playa', 'Fútbol', 'Running');
