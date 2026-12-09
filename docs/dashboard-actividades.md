# Dashboard de actividades y filtros de sesión

Comportamiento acordado e implementado en API, web y mobile:

1. Actividades que estoy gestionando.
2. Actividades a las que estoy unido (sin repetir las que organizo).
3. Actividades que podrían interesarte: las demás actividades disponibles, excluyendo las dos secciones anteriores.

Cada sección tiene su propia paginación de diez elementos y su propio estado de carga, error, reintento y vacío. Se conserva el criterio temporal de la búsqueda existente: actividades programadas y futuras. Las propias se incluyen aunque estén completas; las ajenas requieren cupos libres. El historial de terminadas continúa en el perfil.

Las tarjetas muestran el traslado antes de unirse: «Buscando traslado» cuando `requiereVehiculo` es verdadero y «Con locomoción» cuando `tieneVehiculo` es verdadero. Son indicadores independientes declarados por el organizador; pueden mostrarse juntos. Si ninguno está marcado, no se infiere una situación de traslado. Tener vehículo no garantiza asientos disponibles.

Los filtros afectan únicamente a «Actividades que podrían interesarte». La primera visita de una sesión obtiene los deportes de interés de `GET /api/usuarios/yo/perfil`. Si no hay deportes de interés, no se limita por deporte. Después prevalece la selección aplicada por el usuario, incluso si desmarca todos los deportes. Limpiar/restablecer deja los filtros vacíos.

Los filtros se almacenan junto con la sesión existente: `localStorage` en web y `expo-secure-store` en mobile. Se recuperan al navegar, recargar o reabrir la aplicación, y se descartan al cerrar sesión, al recibir un vencimiento de sesión o al iniciar otra sesión/cuenta. No se sincronizan entre dispositivos. No se guardan ubicación ni resultados. Los errores al obtener los intereses muestran reintento y no sustituyen silenciosamente los filtros por una búsqueda general.

## Contrato y depuración

`GET /api/actividades` acepta `grupo=gestionando|unido|otras`, además de los filtros existentes. El usuario se toma de la sesión autenticada. Si se omite `grupo`, conserva la búsqueda general anterior. La respuesta mantiene `{ actividades, pagina, hayMas }`.

Cada actividad del listado incluye `tieneVehiculo` y `requiereVehiculo`, leídos respectivamente de `organizador_tiene_vehiculo` y `requiere_vehiculo`. Los clientes validan ambos booleanos antes de mostrar las tarjetas. No requiere migración ni consultas adicionales por actividad.

Flujo de API: `ActividadesControlador.buscar` → `ActividadesServicio.buscar` → `ActividadesRepositorio.buscarDisponibles` → `agregarFiltros`. Las condiciones de relación se resuelven en SQL con `EXISTS`, usando los índices existentes; no se consulta por cada tarjeta y no se agregan migraciones. La búsqueda sigue siendo una consulta directa; el evento de creación descrito abajo solicita su actualización.

En ambos clientes, `useFiltrosDeSesion` restaura/inicializa la selección; `almacenSesion` la persiste y la elimina junto con la sesión; `useActividadesPorGrupo` consulta cada sección. En web se conserva la aplicación automática de filtros válidos después de 350 ms; en mobile se aplican desde el panel. Mobile usa una sola `SectionList` y refresca las secciones al volver al dashboard, conservando los filtros.

En el formulario de creación, «Traslado» aparece antes de «Recorrido» para decidir si hay vehículo antes de elegir origen y destino. Los textos visibles, botones y mensajes de validación usan «Participantes externos»; los nombres internos del contrato se conservan.

## Actualización de Explorar al crear una actividad (8/12/2026)

Al confirmar una creación nueva, `CrearActividadServicio.crear` emite `actividadCreada` **después del commit**. Recuperar el resultado de una clave idempotente, incluso después del bloqueo por un envío concurrente, no repite el evento. Un fallo de escritura o de commit no emite nada; una falla del observador se registra sin deshacer la creación.

`conectarActualizacionesDeActividades`, en `api/src/suscripciones.ts`, conecta ese evento con `TiempoReal.emitirATodos`. El aviso Socket.IO `actividades:actualizadas` contiene únicamente `{ actividadId }` y llega a las conexiones autenticadas. No crea una notificación CU40, no transporta datos de la actividad y no necesita consultas SQL ni migraciones.

Web y mobile reutilizan el socket de `ProveedorNotificaciones`. `actualizacionesActividades.ts` valida el aviso y usa la misma clase `Observable` para avisar a los listados de esa sesión. Agrupa avisos cercanos en 100 ms y cancela los listeners y temporizadores al desmontar. Conectar/reconectar o volver a primer plano también solicita una actualización, para recuperar altas ocurridas sin conexión.

`useActividadesPorGrupo` refresca las páginas cargadas de cada sección con sus filtros, ubicación y sesión actuales. Conserva las tarjetas durante la consulta, reemplaza los resultados y descarta respuestas anteriores cuando cambia la búsqueda. Se mantiene la clasificación existente: el creador la ve en «organizando»; otro usuario puede verla en «podrían interesarte» según filtros, fecha, estado y cupo.

Para depurar, seguir: `CrearActividadServicio.crear` (tras la transacción) → suscripción en `conectarActualizacionesDeActividades` → `TiempoReal.emitirATodos` → `recibir` en `actualizacionesActividades.ts` del cliente → efecto de consulta en `useActividadesPorGrupo` → búsqueda de API indicada arriba.

Prueba manual entre dos cuentas: mantener Explorar abierto con B, crear con A una actividad futura que cumpla los filtros de B y tenga cupo, y comprobar que aparece sin navegar ni recargar. Repetir con filtros que la excluyan y comprobar que no aparece; luego desconectar B, crear otra con A y reconectar B. Para probar este cambio en el entorno publicado se necesita actualizar API y web y actualizar el código de mobile (recompilar el APK si se usa una release).

Validación local del cambio: las 353 pruebas habilitadas de API pasaron, incluidas las nuevas comprobaciones de emisión después del commit, fallo de commit, idempotencia, aislamiento de fallos y desuscripción. Las suites de web y mobile y los chequeos de tipos y lint de los archivos cambiados pasaron. Se verificó además el recorrido de creación → evento → Socket.IO real → observadores de web y mobile, con dos sesiones, rechazo de un token inválido y reintento sin duplicación; la persistencia y las sesiones de esa prueba fueron dobles en memoria.

La cobertura global de API quedó en 62,69 % de líneas y el comando de cobertura terminó con error por el mínimo de 70 %. Se omitieron 107 pruebas de integración por falta de configuración de las bases locales; Docker Desktop tampoco estaba disponible. No se validó el cambio contra las bases reales ni contra el despliegue publicado.

## Validación local del 14/11/2026

- API: lint, formato, compilación y 197 pruebas aprobadas, incluidas integración real del dashboard y de CU10 contra `faltauno_test` local y Redis `/15`. Cobertura de líneas de servicios: 98,05 %.
- Web: lint, formato, compilación y 32 pruebas aprobadas.
- Mobile: lint, formato, tipos y 36 pruebas aprobadas.
- Las pruebas de sesión verifican recuperación tras recarga, selección vacía, actualización del usuario, sesión nueva, otra cuenta, vencimiento, datos inválidos y cierre concurrente con un guardado.
- Las pruebas SQL verifican grupos excluyentes, aislamiento por usuario, propias completas, exclusión de pasadas/canceladas, organizador eliminado, filtro de deportes y paginación independiente.
- Las pruebas de traslado verifican las cuatro combinaciones de vehículo propio y búsqueda de traslado, tanto en la respuesta del servicio como en el listado desde PostgreSQL antes de unirse.

El usuario confirmó conformidad con los cambios al verificarlos en esta sesión. Quedan pendientes la revisión y pruebas cruzadas por otro integrante y el CI remoto. El documento Word mencionado en la guía del proyecto no estaba disponible en las ubicaciones locales consultadas; se usaron el código, los contratos y el acuerdo de esta tarea como fuentes.
