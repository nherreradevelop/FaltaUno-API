# CU07 — Mensajería privada

Implementación coordinada de FaltaUno-API, FaltaUno-Web y FaltaUno-Mobile en la rama `codex/cu07-mensajeria` de cada repositorio.

## Alcance acordado

- Todos los usuarios con cuenta activa pueden enviarse mensajes. La restricción de amistad y la preferencia de CU05/CU06 quedan pendientes por decisión del equipo.
- Una conversación privada por par de usuarios, creada con el primer envío confirmado.
- Diez conversaciones por tanda, ordenadas por el último mensaje; veinte mensajes por tanda, presentados cronológicamente.
- Máximo inicial de 2.200 caracteres Unicode, configurable con `MENSAJERIA_MAX_CARACTERES` en la API. Los clientes reciben el límite vigente en la conversación.
- Lectura al mostrar el mensaje con la conversación activa y la aplicación en primer plano. La lista por sí sola no marca mensajes como leídos. Cada participante conserva una secuencia de lectura que únicamente avanza.
- El indicador cuenta conversaciones con mensajes recibidos sin leer. Cero oculta el globito y desde diez se muestra `9+`.
- Push móvil con texto genérico, sin el contenido privado, que abre la conversación al tocarlo. Los mensajes no se insertan en la campana de CU40. La web muestra el indicador y actualiza el historial mediante el socket compartido.
- Los mensajes no se editan. El borrador se conserva cuando falla el envío y al navegar dentro de la sesión.
- Web y mobile presentan la conversación con un encabezado compacto y un campo redondeado al pie: “Escribí tu mensaje”, con el botón de enviar al lado. El campo crece con el texto; en Android permanece visible sobre el teclado.
- Retención de seis meses calendario desde el envío de **cada mensaje**. Si el día no existe en el mes de destino, vence el último día de ese mes, a la misma hora UTC. Por ejemplo, 31/08/2026 vence el 28/02/2027. Se excluyen de consultas e indicadores al vencer; MongoDB elimina físicamente los documentos mediante TTL.
- Ante cierre de cuenta, el otro participante conserva el historial vigente como “Usuario eliminado”, sin foto ni enlace al perfil; la conversación queda en solo lectura.

## API y datos

`api/src/modulos/mensajeria/` contiene entidad, DTO, controlador, servicio, repositorios MongoDB/PostgreSQL, eventos, observador y Swagger. `suscripciones.ts` conecta los observadores y `index.ts` crea las dependencias.

MongoDB almacena `conversaciones` (IDs de participantes, secuencia, lectura y fecha de última actividad) y `mensajes` (texto y vencimiento individual). El resumen de contenido se consulta desde los mensajes vigentes: no quedan copias del texto vencido dentro de la conversación. PostgreSQL aporta identidades públicas en una consulta por lote. Redis sigue conservando sesiones; Socket.IO transporta invalidaciones, no el historial.

El mensaje y el avance del resumen se escriben en una transacción MongoDB. Índices únicos protegen el par, la secuencia y `(emisorId, idEnvioCliente)`. El cliente conserva el identificador de un envío incierto para reintentar sin duplicarlo, también si navega y vuelve. Reutilizarlo con otro destinatario o contenido devuelve 409.

Los eventos se emiten después del commit. Los observadores de tiempo real y push son independientes: si falla el aviso, el mensaje permanece guardado y se recupera al consultar. La cola push existente persiste los reintentos. Las reconexiones descargan todas las tandas posteriores necesarias, no solamente los últimos veinte mensajes. El cursor de sincronización se mantiene separado de las respuestas de envíos propios para no saltar mensajes entrantes concurrentes.

Todas las rutas requieren sesión y verifican pertenencia antes de recuperar o modificar una conversación. Una conversación ajena responde 404. Los errores del driver se registran sin documentos ni texto privado.

### Endpoints

| Método | Ruta bajo `/api`                                  | Resultado                                                              |
| ------ | ------------------------------------------------- | ---------------------------------------------------------------------- |
| GET    | `/conversaciones?cursor=...`                      | Diez conversaciones y cursor siguiente.                                |
| GET    | `/conversaciones/no-leidas`                       | Cantidad de conversaciones pendientes.                                 |
| GET    | `/conversaciones/con-usuario/:usuarioId`          | Cabecera y permisos, sin crear documentos vacíos.                      |
| GET    | `/conversaciones/:id/mensajes?antesDe=...`        | Veinte mensajes anteriores; sin cursor, los últimos veinte.            |
| GET    | `/conversaciones/:id/mensajes?despuesDe=...`      | Veinte mensajes posteriores y cursor de recuperación.                  |
| POST   | `/conversaciones/con-usuario/:usuarioId/mensajes` | `{ contenido, idEnvioCliente }`; 201 nuevo o 200 reintento confirmado. |
| PUT    | `/conversaciones/:id/lectura`                     | `{ hasta: secuencia }`; devuelve cantidad pendiente.                   |

`antesDe` y `despuesDe` son mutuamente excluyentes. OpenAPI está disponible en `/api/docs`.

## Configuración local

MongoDB necesita un replica set para transacciones. `docker-compose.yml` monta los scripts de `infra/mongo/`: habilitan el replica set local `rs0`, preservan el volumen existente e inicializan la réplica con un healthcheck autenticado. No se ejecutan migraciones sobre PostgreSQL compartido.

Si la API corre fuera de Docker, usar `directConnection=true` en la conexión local para evitar que el driver intente resolver el hostname interno `mongo`. La plantilla `.env.example` incluye esta opción. Si existe un override de puertos, usar el puerto expuesto por ese override. Dentro de Docker se mantiene el hostname `mongo`.

Android reutiliza `FCM_PROYECTO_ID` y `FCM_CREDENCIALES_ARCHIVO`. iOS registra un token Expo y requiere `EXPO_PUBLIC_EAS_PROJECT_ID` (o el proyecto EAS del build), credenciales APNs configuradas en EAS y un nuevo build con notificaciones remotas habilitadas. La denegación de permisos o la falta de esas credenciales no impide usar el chat y su indicador. No se agregaron dependencias.

En despliegue, publicar por HTTPS/WSS y proteger bases, respaldos y accesos a infraestructura. No se implementa cifrado de extremo a extremo.

## Integración pendiente con CU33

CU33 todavía no está implementado en este checkout. Su proceso de cierre debe marcar la cuenta como no activa e invalidar sus sesiones y dispositivos push; después debe invocar `contexto.mensajeria.anonimizarUsuario(usuarioId)` antes de eliminar la fila de identidad. El método sustituye los IDs en conversaciones y mensajes por un alias aleatorio, elimina la clave del par y la lectura de esa cuenta, cierra las conversaciones y avisa al participante restante. Es idempotente y participa en los reintentos del cierre.

Hasta conectar ese proceso, la consulta también trata como “Usuario eliminado” a una identidad inexistente o no activa y bloquea nuevos envíos a ella. Esto protege la presentación y el envío, pero la eliminación física de referencias requiere invocar el método de anonimización desde CU33. No se expone una ruta pública para anonimizar cuentas ajenas.

CU16 (chat grupal) sigue pendiente; este cambio incorpora únicamente conversaciones privadas al indicador. El silenciamiento de actividades de CU20 no afecta estas conversaciones privadas.

## Depuración y pruebas

Para seguir un envío: `MensajeriaControlador.enviar` → `MensajeriaServicio.enviar` → `MensajeriaRepositorio.guardar/guardarEnTransaccion` → `Observable.notificar` → `MensajeriaObservador.actualizar/notificarPush`. En los clientes: `useConversacion.enviar`, `conectarActualizacionesMensajeria` y `useConversacion.cargar`.

Pruebas de servicio: `npm --prefix api test -- --runInBand mensajeria.servicio.test.ts`.

Las pruebas reales de MongoDB se habilitan con `MONGOD_TEST_BINARY` apuntando a un `mongod` local: `npm --prefix api test -- --runInBand mensajeria.integracion.test.ts`. La suite inicia su propio replica set en un puerto libre de loopback, crea una base temporal y limpia únicamente ese proceso y directorio; no usa credenciales ni bases compartidas.

Web y mobile incluyen `test/mensajeria.test.mjs` en `npm test`, además de pruebas de apertura y registro push. La evidencia se guarda en `docs/testing/cu07/`: incluye una entrega FCM real observada en el emulador Android y la revisión visual del diseño final en Chrome y Android. La validación en dispositivos físicos e iOS sigue pendiente; las pruebas automatizadas usan emisores y tokens de prueba.
