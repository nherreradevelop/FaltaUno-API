# Verificación de CU07

Las verificaciones de la tabla y las capturas PNG corresponden al 18/12/2026. El diseño final del chat fue revisado visualmente el 23/12/2026; ver el registro adicional al final.

| Verificación                      | Resultado                                                                                                                                                   |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API completa con Jest y cobertura | 526 pruebas aprobadas; 118 omitidas por las condiciones de entorno de las suites existentes.                                                                |
| CU07 sobre MongoDB real           | Siete pruebas aprobadas en un replica set temporal de loopback, incluyendo concurrencia, rollback, cursores, lectura, retención y anonimización.            |
| Cobertura de servicios            | 96,92 % de líneas global; 98,50 % en `mensajeria.servicio.ts`.                                                                                              |
| Web                               | Pruebas de `test/*.test.mjs`, TypeScript, ESLint y build de Vite aprobados. Vite informa el aviso de tamaño del bundle principal, superior a 500 kB.        |
| Mobile                            | Pruebas de `test/*.test.mjs` y `redLocalAndroid.test.cjs`, TypeScript y ESLint aprobados. Incluye registro iOS simulado y apertura segura del push de chat. |
| Navegador                         | Diez escenarios aprobados en Edge headless con datos simulados; sin errores de JavaScript.                                                                  |
| Docker Compose                    | Configuración validada con `docker compose config --quiet`. No se levantó el stack: el daemon Docker no estaba disponible.                                  |

El navegador verificó el indicador de chats sin leer (oculto con cero, actualización en vivo, 9+ y descuento al leer), listado de 10+2 conversaciones, historial de 20+20+5 mensajes, lectura visible, reintento después de perder una respuesta ya persistida, máximo de caracteres, conservación del borrador al navegar, recuperación de 45 mensajes perdidos, cuenta eliminada en solo lectura y presentación a 390 px. Ver `web-resultados.json` y las tres capturas PNG de esta carpeta.

`verificar-web.cjs` reproduce esos escenarios con Vite en loopback y peticiones interceptadas. No usa cuentas ni bases compartidas. Requiere Playwright disponible como módulo `playwright` o mediante `PLAYWRIGHT_MODULE`. `PLAYWRIGHT_EXECUTABLE` permite indicar un navegador compatible; si se omite, usa Chromium instalado por Playwright. Sus selectores se actualizaron para el diseño final; las capturas conservan la ejecución histórica indicada arriba.

La conexión con el cierre completo de cuenta depende del futuro CU33; el método interno de anonimización y su resultado se verificaron contra MongoDB real. Las pruebas en dispositivos físicos e iOS siguen pendientes.

## Verificaciones posteriores

- 22/12/2026: entrega FCM real en API Docker y emulador Android. El aviso genérico se observó en la bandeja del sistema; ver `push-android-resultados.json`. No se completó el toque del aviso en esa ejecución.
- 23/12/2026: revisión visual del diseño final en Chrome y Android API 37. Se comprobó el campo al pie, su crecimiento con texto y su visibilidad sobre el teclado Android. Los borradores de prueba se limpiaron sin enviarlos. Web pasó compilación y lint; mobile pasó TypeScript y lint; las cuatro pruebas existentes de mensajería pasaron en cada cliente. Ver `chat-interfaz-resultados.json`.
- 23/12/2026, antes de publicar los PR: regresión después de integrar `develop` con CU20 en los tres repositorios. API: 547 pruebas aprobadas y 119 omitidas por condiciones de entorno; 43 suites aprobadas, incluidas las siete pruebas de CU07 con MongoDB temporal real. Cobertura de líneas de servicios: 97,01 % global y 98,50 % en mensajería. Web: 143 pruebas aprobadas; mobile: 167. Lint y formato de los archivos versionados de API, compilación API/web, lint/formato completos de ambos clientes y tipos mobile aprobados. El aviso existente de Vite por bundle mayor a 500 kB se mantiene. No se aplicaron migraciones en bases compartidas.
