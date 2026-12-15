# Integración completa con Docker local — 15/12/2026

Se habilitaron las 118 pruebas de integración previamente omitidas y se ejecutó la suite completa de la API con cobertura: **612 pruebas aprobadas, 49 suites aprobadas y cero omisiones**. Código de salida: 0.

## Entorno

- PostgreSQL 17 de `faltauno-postgres`, puerto local 5432, base exclusiva `faltauno_test`.
- Redis 7 de `faltauno-redis`, puerto local 6379, base lógica 15.
- MongoDB 8 de `faltauno-mongo`, puerto local 27018 (el puerto 27017 está ocupado por otro servicio de esta PC).
- Todas las suites SQL validan localhost y usan esquemas temporales propios. Las suites Mongo crean bases temporales aleatorias. No se utilizó Supabase.

## Resultado por suite de integración

| Suite                                             | Pruebas aprobadas |
| ------------------------------------------------- | ----------------: |
| Pagos, HTTP/SQL y retención                       |                33 |
| Gastos, HTTP/SQL y concurrencia                   |                31 |
| Unirse a actividad                                |                 8 |
| Valoraciones                                      |                 2 |
| Cola y dispositivos push en MongoDB               |                 5 |
| Creación de actividades                           |                 8 |
| Entregas idempotentes de notificaciones           |                 3 |
| Actividades iniciadas, búsqueda y Mis actividades |                18 |
| Secciones de explorar                             |                 5 |
| Transiciones de estado                            |                 5 |
| **Total de integración**                          |           **118** |

Las otras 494 pruebas también aprobaron en la misma ejecución. Al finalizar se verificó que no quedaron esquemas temporales de estas suites ni bases temporales de notificaciones/push en MongoDB.

## Cobertura global de servicios con todas las integraciones

| Métrica    |        Cobertura | Mínimo original |
| ---------- | ---------------: | --------------: |
| Líneas     | 97,06% (628/647) |             70% |
| Sentencias | 96,17% (679/706) |             70% |
| Funciones  | 93,28% (139/149) |             70% |
| Ramas      | 94,54% (364/385) |             70% |

Gastos y Pagos obtuvieron 100% en las cuatro métricas. Se conservaron los umbrales y el alcance medido de Jest.

## Repetir la ejecución

Desde `api/`, con los contenedores iniciados y la base `faltauno_test` existente:

```powershell
$env:NODE_ENV = 'test'
$env:POSTGRES_URL_TEST = 'postgres://faltauno:faltauno_dev@localhost:5432/faltauno_test'
$env:REDIS_URL_TEST = 'redis://localhost:6379/15'
$env:MONGO_URL_TEST = 'mongodb://faltauno:faltauno_dev@localhost:27018/?authSource=admin'
npm run test:cobertura -- --runInBand
```

Las credenciales anteriores son las de desarrollo de Docker incluidas en `docker-compose.yml`. En CI, MongoDB usa 27017; el puerto 27018 corresponde al override local de esta PC.
