# CU16 — Chat grupal de actividad

Implementación de API sobre el chat CU07 y la participación vigente de CU31.

| Operación                             | Ruta                                               |
| ------------------------------------- | -------------------------------------------------- |
| Consultar historial y estado del chat | `GET /api/actividades/:actividadId/chat`           |
| Enviar mensaje                        | `POST /api/actividades/:actividadId/chat/mensajes` |

Todas las rutas requieren `Authorization: Bearer <sesión>`.
El envío recibe `{ contenido, idEnvioCliente }`, donde `idEnvioCliente` es un UUID generado por el cliente.
El emisor se toma exclusivamente de la sesión. El mismo UUID y texto permiten reintentar sin duplicar mensajes ni avisos.
La respuesta de envío es el mensaje, con HTTP 201 para uno nuevo y 200 para un reintento confirmado.

El historial devuelve `actividadId`, `nombre`, `soloLectura`, `maxCaracteres`, `mensajes`, `antesDe`, `despuesDe`,
`retencionMeses`, `historialVenceEn` e `historialVencido`.
Incluye veinte mensajes cronológicos por página. Usar `antesDe` para cargar mensajes anteriores o `despuesDe` para recuperar novedades;
los dos cursores son mutuamente excluyentes. Cada mensaje incluye su secuencia, fecha ISO, contenido, `esPropio` y autor público.
Los autores sin cuenta activa aparecen como “Usuario eliminado”, sin identificador público.

La membresía se consulta en PostgreSQL en cada lectura y envío: organizador o participación con `fecha_salida IS NULL`.
No hay una segunda lista de miembros en Mongo que pueda desincronizarse al unirse, abandonar o ser removido.
Al incorporarse se accede automáticamente a todo el historial existente.
Se mantienen bloqueos compartidos sobre actividad y participación durante la operación para evitar carreras con cambios de estado o remociones.
Las actividades archivadas o canceladas son de solo lectura.

Los mensajes se guardan en `mensajes_actividad` y el contador en `chats_actividad`, dentro de una transacción MongoDB.
Se requiere replica set, como en CU07. Los índices únicos impiden repetir secuencias y claves de envío.
RN5/RNF-16: `CHAT_ACTIVIDAD_RETENCION_MESES` define el plazo del historial completo desde `fecha_archivado` o
`fecha_cancelacion`. El valor inicial es seis meses calendario UTC, alineado con la política existente de pagos,
pero configurable para CU16. Los mensajes antiguos de una actividad Programada o Iniciada no vencen.
Hasta el cierre y durante el plazo posterior se conserva todo el historial en su actividad; después se devuelve
vacío con `historialVencido: true`, incluso si la eliminación física aún está pendiente.
La tarea de limpieza se ejecuta al arrancar y cada hora, por lotes, y registra fallas para reintentarlas sin superponerse.
Conserva únicamente el contador y una marca de historial retirado, sin contenido de mensajes.
Si una actividad cerrada antigua no tiene fecha de cierre, no se inventa una fecha ni se elimina su historial;
se debe completar esa fecha para que le aplique la retención. Aumentar el plazo no recupera datos ya retirados.
Se reutiliza `MENSAJERIA_MAX_CARACTERES` (2200 por defecto), contado en caracteres Unicode.

Después de persistir se emite `chatActividad:actualizada` con `{ actividadId }` a las salas personales de los miembros actuales.
El cliente debe volver a consultar la ruta autenticada. No se difunde texto por Socket.IO.
También se encola push a los demás miembros, respetando el silencio de CU20 y sin persistir avisos en la campana, como CU07.
Un fallo de canal/destinatario se registra sin impedir los demás avisos ni revertir el mensaje.

| HTTP | Código / significado                                                 |
| ---- | -------------------------------------------------------------------- |
| 400  | `DATOS_INVALIDOS`: texto vacío/extenso o parámetros inválidos        |
| 401  | `SESION_INVALIDA`                                                    |
| 403  | `SIN_ACCESO_CHAT`: el usuario no participa actualmente               |
| 404  | `ACTIVIDAD_NO_ENCONTRADA`                                            |
| 409  | `CHAT_SOLO_LECTURA` o `ENVIO_REUTILIZADO`                            |
| 503  | `CHAT_NO_DISPONIBLE`: error técnico registrado sin contenido privado |

Los clientes web/mobile deben conservar el borrador y la clave de envío ante errores, mostrar los motivos de validación,
desactivar el envío en modo solo lectura y retirar el acceso ante 403. Este cambio implementa el backend; no modifica esos repositorios.
RN2–RN6 están cubiertas: salida revoca acceso; historial cronológico para miembros vigentes; largo configurable;
retención tras cierre; escritura únicamente en Programada o Iniciada. Cualquier otro estado queda en solo lectura.

Pruebas: `npm test -- --runInBand chat-actividad acceso-chat` desde `api`.
Para las pruebas de MongoDB real, definir `MONGOD_TEST_BINARY` con la ruta al ejecutable local.
El proceso usa una base temporal en loopback y la elimina al terminar; no conecta a las bases de la aplicación.
La membresía y los cierres PostgreSQL se prueban con dobles; la concurrencia, los índices, el rollback Mongo y la
eliminación física por retención se prueban contra MongoDB real.
