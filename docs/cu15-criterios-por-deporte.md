# CU15 – Criterios de pronóstico por deporte

Cada deporte tiene en `deporte` lo que el pronosticador tiene que tener en cuenta (migración `009_cu15_criterios_pronostico_deporte.sql`):

| Columna                | Qué es                                                                                                       | Quién la usa                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `umbrales`             | JSON con límites `{ "amarillo": x, "rojo": y }` por dato (viento, ráfagas, lluvia, calor, punto de rocío...) | Semáforo, informe sin IA y prompt (workflow P de n8n) |
| `guia_pronostico`      | Texto con los criterios del deporte                                                                          | Solo el prompt del agente de IA                       |
| `guia_version`         | Versión de la guía; se guarda en la tarjeta del informe                                                      | Trazabilidad                                          |
| `duracion_default_min` | Duración que se asume si la actividad no la trae                                                             | Ventana de horas a evaluar                            |
| `unidad_viento`        | `kmh` o `kn` (surf)                                                                                          | Umbrales de viento en la misma unidad que los datos   |

## Cómo lo usa el workflow P

1. `PG Leer deporte` y `SUPA Leer deporte` traen la fila; se usa la que tenga `umbrales` (primero Postgres).
2. `Variables para el agente` evalúa toda la actividad (inicio + duración), calcula el semáforo con los umbrales y arma el contexto.
3. `AI Agent` recibe el prompt base más la guía y los umbrales del deporte de la actividad.
4. Si la IA falla, `Armar informe` muestra los motivos del semáforo con sus límites.

Datos opcionales que acepta la entrada del workflow: `duracionMin`, `rumboIda` (N, NE, E, SE, S, SO, O, NO), `techado` y `superficie` (pasto, sintetico, hormigon, arena, parquet). Solo se aceptan esos valores: van al texto que lee el modelo.

## Agregar o ajustar un deporte

- Deporte nuevo: fila en `deporte` con las cinco columnas y, en el workflow P, su entrada en `DEPORTES` y `DEPORTE_ID` de "Armar requests por deporte" (variables de Open-Meteo que necesita).
- Cambio en la guía: actualizar el texto y subir `guia_version` en 1.
