# Notificaciones Android con Firebase

## Configuración

Proyecto Firebase `faltauno-android` (FaltaUno Android), plan Spark, solo aplicación Android `uy.faltauno.app`. FCM HTTP v1 está habilitado. Analytics, Gemini y el programa opcional de desarrolladores no se activaron.

Cuenta del servidor: `faltauno-push@faltauno-android.iam.gserviceaccount.com`, rol `roles/firebasecloudmessaging.admin`. La clave privada está en `.secrets/firebase-admin.json`, ignorada por Git y excluida del contexto Docker. No copiarla a Mobile ni a variables `EXPO_PUBLIC_*`.

En `api/.env`:

```dotenv
FCM_PROYECTO_ID=faltauno-android
FCM_CREDENCIALES_ARCHIVO=../.secrets/firebase-admin.json
```

Para Docker local, desde la raíz:

```powershell
docker compose -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.push.yml up -d --build api
```

El último archivo monta la clave como `/run/secrets/firebase-admin.json` en solo lectura y ajusta la variable del contenedor. El resto de las conexiones conserva el entorno vigente: PostgreSQL compartido de Supabase, MongoDB y Redis locales. No se aplican migraciones SQL.

En el entorno local de CU07, `docker-compose.override.yml` también incluye ese montaje y la variable, para que el arranque habitual conserve el push habilitado. Ese override requiere que exista la credencial local indicada; la clave no se incorpora a la imagen ni a los clientes.

Mobile contiene `google-services.json` con los identificadores públicos de la app. `app.config.ts` configura `expo-notifications` y `android.googleServicesFile`. Después de cambiar módulos nativos o ese archivo hay que reconstruir Android; Expo Go no sirve para esta prueba. No se configuraron credenciales APNs ni notificaciones remotas iOS.

## Flujo y depuración

1. `usePushAndroid` → `registrarPushAndroid`: canal `faltauno`, permiso de Android y token nativo FCM. La instalación se identifica con un UUID persistido en SecureStore. Se renueva al abrir la app o cambiar el token.
2. `PUT /api/notificaciones/dispositivos/:instalacionId` → `PushControlador.registrar` → `PushServicio.registrar` → `PushRepositorio.registrar`. La cuenta se toma de la sesión; MongoDB solo guarda su hash, nunca el bearer original.
3. `NotificacionesServicio.notificar` persiste CU40 y emite `NotificacionCreada`. `conectarPushAndroid`, en `suscripciones.ts`, conecta el observador que encola después de persistir, sin esperar a FCM en el caso de uso.
4. `PushServicio.procesar` reclama entregas con reserva temporal. Antes de enviar confirma dispositivo, cuenta, hash de sesión y vigencia en Redis. `Fcm.enviar` usa HTTP v1 con tiempos de espera. No hay llamadas externas dentro de transacciones de dominio.
5. El toque pasa por `leerDatosPush`: valida cuenta, ID de notificación y destino actividad/perfil. Marca como leída mediante la API; si falla el marcado, conserva la navegación prevista por CU40. Los contadores se confirman en la API.
6. `desvincularPushAndroid` se ejecuta antes de cerrar la sesión: elimina el registro autenticado, limpia avisos y desregistra el token nativo. Todos los listeners tienen limpieza. Socket.IO no genera avisos locales adicionales.

### Mensajes privados (CU07)

`MensajeriaServicio.enviar` confirma el mensaje y emite `mensajeEnviado`. `conectarMensajeria`, en `suscripciones.ts`, conecta dos observadores independientes: actualización por Socket.IO y `MensajeriaObservador.notificarPush`. Este último reutiliza `PushServicio.encolar` y FCM, con el texto genérico “Recibiste un mensaje nuevo.” y destino `conversacion`. No se crea una entrada en la campana de CU40 ni se incluye el contenido privado del mensaje en el push.

Mobile reconoce el ID UUID del mensaje, valida que el destinatario coincida con la sesión y navega a `/mensajes/:id`. La lectura se confirma cuando el chat muestra los mensajes, mediante CU07; no se intenta marcar el UUID como una notificación de CU40.

El 22/12/2026 se detectaron avisos de chat pendientes porque la credencial configurada en `api/.env` no estaba montada dentro del contenedor. Se habilitó el montaje de solo lectura en el override local y se recreó únicamente la API. Después se adelantó el reintento de un mensaje de prueba ya existente, sin crear otro mensaje: la entrega finalizó, la instalación y su sesión siguieron vigentes y se observó en la bandeja Android el aviso real de FaltaUno con el texto genérico. Ver [evidencia de CU07](testing/cu07/push-android-resultados.json).

## Cola y límites de entrega

MongoDB conserva `dispositivos_push` y `entregas_push`, con índices por usuario/token, entregas pendientes y vencimiento. La clave de entrega combina notificación, instalación y sesión. Los fallos recuperables se reintentan con espera creciente; `UNREGISTERED` retira únicamente el token rechazado. Los avisos vencen con la retención de 30 días de CU40.

La cola tolera reinicios después de encolar y reservas vencidas. El evento entre persistir el aviso y encolarlo es Observer en memoria: una caída justo en ese intervalo puede perder el push de un aviso que permanece disponible en la campana. Los casos de uso que reentregan avisos idempotentes recuperan ese encolado al reintentar. Un fallo después de que FCM acepta un envío y antes de confirmar la cola puede repetir la entrega; el `tag` Android conserva una sola entrada por notificación en la bandeja.

Android y FCM deciden cuándo entregar: el cierre normal/segundo plano admite recepción; “Forzar detención” desde ajustes suspende entregas hasta volver a abrir la app. Esta integración no promete recepción tras forzar detención.

## Pruebas

- `push.servicio.test.ts`: aislamiento por cuenta/sesión, baja, token inválido, reintentos, errores sin secretos y limpieza del procesamiento.
- `push.rutas.test.ts`: HTTP autenticado, validación de UUID/token/plataforma, identidad desde la sesión y alta/baja del observador.
- `push.repositorio.integracion.test.ts`: MongoDB temporal exclusivamente local; deduplicación concurrente, reservas, renovación, bajas y retención.
- `fcm.test.ts`: payload, proyecto, canal y clasificación de respuestas FCM simuladas.
- `notificaciones.servicio.test.ts`: evento solo después de persistir, incluso si falla posteriormente el contador.
- Mobile `pushAndroid.test.mjs`: destinos admitidos, cuenta activa e identificadores válidos; rechaza rutas arbitrarias.
- Mobile `pushAndroid.ciclo.test.mjs`: permiso denegado, canal con sonido predeterminado, registro/renovación, cierre con registro pendiente, limpieza y ausencia de registro iOS, con adaptadores nativos simulados.

Las pruebas de Mongo requieren `MONGO_URL_TEST` local y crean/borran únicamente su base temporal `faltauno_test_push_*`. No usan la base compartida.

### Ejecución del 14/12/2026

APK debug x86_64 compilado e instalado en `Medium_Phone_API_37.0`, Android API 37 con Google Play Services. Se otorgó el permiso desde el diálogo del sistema. Cuenta de demostración Diego Rodríguez, instalación `822b0fcb-4c6d-481c-9c70-a2f0f5c2f38b`. MongoDB y Redis locales; no se cambiaron datos SQL compartidos para estas pruebas.

| Prueba real FCM             | Aviso de prueba            | Resultado                                                                                                                                                                             |
| --------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App abierta                 | `6b20461f652a1d2b43161078` | Banner y bandeja Android. Al tocarlo abre Running en el Prado; Mongo confirma `leida: true`.                                                                                          |
| App en segundo plano        | `6b20467135a1372809f2ec77` | Banner Android sobre el inicio del teléfono.                                                                                                                                          |
| App cerrada desde recientes | `6b204691d7d30dc80250449e` | Se comprobó que el proceso no estaba activo antes de enviar. Llegó el aviso; al tocarlo abrió la app desde cero, recuperó sesión, abrió Running en el Prado y confirmó `leida: true`. |
| Cerrar sesión               | —                          | Registros de dispositivos: cero. Avisos del sistema limpiados y regreso al login.                                                                                                     |
| Cambiar Diego → Elian       | —                          | Mismo UUID de instalación, un único registro asociado al nuevo usuario. Sin errores nativos en el nuevo inicio.                                                                       |
| Restaurar Diego             | —                          | Se cerró Elian y se restauró la sesión original; Android y Docker quedaron activos.                                                                                                   |

Los tres avisos se procesaron en un intento. No se simularon con notificaciones locales: pasaron por CU40, Observer, cola MongoDB, API y FCM real. El script [probar-push-android.ts](../api/scripts/probar-push-android.ts) requiere Mongo local y una única instalación de la cuenta indicada para no notificar otros dispositivos. No expone tokens.

El primer inicio detectó que SDK 58 interpreta `sound: 'default'` del canal como nombre de archivo personalizado. Se corrigió omitiendo esa propiedad, que conserva el sonido predeterminado de Android. Los siguientes inicios no registraron ese error; la prueba automática del ciclo del dispositivo verifica esa configuración.

Validación automática: API 425 pruebas habilitadas aprobadas, 118 omitidas por configuración de integración; además, ocho pruebas de notificaciones/cola ejecutadas contra MongoDB temporal local aprobaron. Mobile: 141 aprobadas. Tipos, lint del código modificado, compilación API, APK y formato verificados.

En la primera comprobación de esta integración, la cobertura global de API quedó por debajo del umbral del 70%: 68% líneas, 65,15% sentencias, 62,41% funciones y 47,79% ramas. `push.servicio.ts` obtuvo 93,47% líneas, 92% sentencias, 80% funciones y 100% ramas. El permiso denegado se verificó con el adaptador nativo simulado; en el emulador se verificó el flujo de permiso concedido.

**Actualización posterior, a pedido del usuario:** se agregaron 69 pruebas de Gastos/Pagos y la cobertura global pasó a 96,75% de líneas, 95,75% de sentencias, 91,94% de funciones y 93,24% de ramas. Los cuatro controles del 70% pasan y las 494 pruebas habilitadas aprobaron. Ver [informe de cobertura](testing/cobertura-servicios-2026-12-14.md). Se conservaron los umbrales y el alcance medido.

**Integraciones habilitadas el 15/12:** aprobaron las 612 pruebas de la API, incluidas las 118 integraciones, sin omisiones. Cobertura de líneas: 97,06%. Ver [evidencia con Docker local](testing/integracion-docker-2026-12-15.md).

Fuentes: [FCM directo con Expo](https://docs.expo.dev/push-notifications/sending-notifications-custom/), [configuración FCM Android](https://docs.expo.dev/push-notifications/fcm-credentials/), [Firebase: precios](https://firebase.google.com/pricing).
