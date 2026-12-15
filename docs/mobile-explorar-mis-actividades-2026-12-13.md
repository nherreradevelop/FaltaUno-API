# Correcciones de Explorar y Mis actividades en Android

## Alcance

- La búsqueda de CU08 devuelve `cupoMaximo`, `cuposOcupados` y `deporte.icono`. Antes la card móvil recibía solo los cupos libres, mostraba `NaN de van`, no dibujaba puntos y utilizaba el ícono genérico. La consulta sigue siendo única e incluye organizador e invitados en la ocupación.
- Mobile presenta el buscador con acceso a filtros, fechas segmentadas y deportes circulares con selección múltiple. La fila horizontal tiene altura propia e indicador de desplazamiento. La hoja completa tiene scroll acotado y pie fijo; usa los roles de la paleta existente, sin dependencias nuevas.
- CU14 FP muestra programadas e iniciadas propias, en ambos roles, por inicio ascendente y con páginas de diez. `GET /api/actividades/mias?pagina=1` toma la identidad de la sesión y excluye archivadas, canceladas y actividades ajenas. El plazo de gastos se informa solo para iniciadas, mediante el cálculo de dominio existente. `/iniciadas` conserva CU42 para los clientes actuales.
- Pendiente: CU14 A1–A3, historial, canceladas e invitaciones. No se agregaron a esta tarea.
- No requiere migraciones, transacciones de escritura, cachés ni observadores nuevos. Las pantallas mantienen sus mecanismos de sesión, reintento y actualización al enfocarse, y limpian consultas pendientes al desmontarse.

## Validación

- API: compilación y 401 pruebas habilitadas aprobadas; 109 omitidas sin variables de integración en la primera ejecución.
- HTTP/PostgreSQL/Redis locales: 36 pruebas aprobadas en esquemas temporales de `faltauno_test`, incluyendo cupos con invitados, ícono, pertenencia, ambos estados y roles, orden, paginación, archivo posterior, sesión y página inválida. No se usó la base compartida para pruebas automatizadas.
- Mobile: tipos, lint de archivos modificados y 131 pruebas aprobadas. Se incluyen pruebas de contrato de cupos para impedir que reaparezca `NaN` ante una respuesta incompleta.
- Android: cards con puntos e ícono, fila horizontal de deportes, apertura y scroll de filtros, navegación de Mis actividades al detalle, carga de Gastos y apertura/cancelación del formulario sin guardar. No se reprodujo un fallo concreto en Gastos; no se modificaron sus reglas.
- iOS no ejecutado. Cambios locales en ramas `codex/fix-mobile-explorar-mis-actividades`; revisión cruzada y CI remoto pendientes.

## Depuración

1. Card: `ActividadesRepositorio.buscarDisponibles` → `aActividadEncontrada` → `aActividadEncontradaDto` → `buscarActividades` y su validación en Mobile → `TarjetaActividad` / `IconoDeporte`.
2. Filtros: `CampoDeBusqueda` / `FiltrosRapidos` → `PantallaExplorar.aplicarFiltros` → cliente de búsqueda. `PanelDeFiltros` conserva cambios en edición hasta aplicar.
3. Mis actividades: `PantallaMisActividades` → `useMisActividades` → `obtenerMisActividades` del cliente → `ActividadesControlador.obtenerMisActividades` → `ActividadesServicio.obtenerMisActividades` → `ActividadesRepositorio.buscarPropiasDeParticipante`.
