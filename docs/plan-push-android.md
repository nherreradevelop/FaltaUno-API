# Notificaciones push de Android — plan

## Alcance solicitado

Convertir los avisos existentes de CU40 en notificaciones del sistema Android, incluidas las recibidas con la aplicación en segundo plano o cerrada. Solo Android. Firebase se configura desde cero. Se conserva la campana, el contador y el estado de lectura de la API.

## Diseño propuesto

1. Agregar `expo-notifications` a Mobile y registrar la aplicación Android `uy.faltauno.app` en un proyecto de Firebase.
2. Pedir permiso de notificaciones, crear un canal Android y registrar el token nativo FCM del dispositivo en la API con la sesión autenticada.
3. Guardar la asociación dispositivo/cuenta/sesión en MongoDB, sin registrar tokens ni credenciales en logs.
4. Cuando CU40 confirma un aviso, emitir un evento Observer; el observador encola su envío push sin bloquear la operación original.
5. Enviar desde la API a FCM HTTP v1 usando `google-auth-library`, ya instalada. No requiere Expo Push Service ni una cuenta de Apple.
6. Deduplicar por notificación y dispositivo, reintentar errores recuperables y retirar tokens que FCM marque como inválidos.
7. Al tocar el aviso, validar la sesión y abrir su actividad o perfil; el estado de lectura y el contador siguen confirmándose en la API.
8. Desvincular el registro al cerrar/cambiar sesión y limpiar listeners y avisos del dispositivo.
9. Reconstruir el development build Android y probar recepción, toque, segundo plano, cierre, permisos denegados y cambio de cuenta.

## Archivos y capas

- `api/src/modulos/notificaciones/`: rutas, DTOs, controlador, repositorio de dispositivos, cola de entregas y observador push. Ampliación acotada del servicio para emitir el evento después de persistir.
- `api/src/infra/fcm.ts`: adaptación a FCM HTTP v1, autenticación, tiempos de espera y clasificación de respuestas.
- `api/src/suscripciones.ts`, `index.ts`, `contexto.ts`, `config/env.ts`: dependencias, conexión de observadores y apagado del procesamiento.
- `api/.env.example`, documentación y configuración Docker de credenciales por archivo: configuración sin secretos versionados.
- Mobile `src/notificaciones/`, `src/api/`, sesión y layout: permiso Android, canal, registro/renovación del token, recepción y apertura.
- Mobile `app.config.ts`, `package.json`, lockfile y configuración de Firebase: integración nativa. Clave privada únicamente en el servidor y fuera de Git.
- Web: sin cambios previstos.
- `db/migrations/`: sin migraciones SQL previstas; dispositivos y entregas pertenecen al módulo de notificaciones en MongoDB.

## Rendimiento y patrones

Observer se conecta en `suscripciones.ts` y desacopla la entrega externa del caso de uso. Repositorios e inyección de dependencias siguen la arquitectura actual. Índices por dispositivo, usuario y entrega pendiente evitan búsquedas completas y duplicados. La cola usa consultas por lote; las llamadas externas no se ejecutan en transacciones de dominio.

## Validación y configuración pendiente

Estado de implementación y configuración: ver [push-android.md](push-android.md). El plan siguiente conserva el alcance aprobado antes de implementar.

- Pruebas de aislamiento entre usuarios/sesiones, duplicados, reintentos, token inválido, registro y desvinculación; adaptador FCM con respuestas simuladas, sin avisar a otras cuentas.
- Tipos, lint, compilación, pruebas existentes y verificación en Android.
- Falta crear/configurar Firebase, descargar `google-services.json` para Android y configurar una identidad del servidor autorizada a enviar mensajes. Las claves privadas no se pegan en el chat ni se guardan en Git.
- El envío real no se considera validado hasta recibir un push mediante FCM en el dispositivo de prueba, incluso con la app cerrada. Una notificación local o de Socket.IO no sustituye esa comprobación.

Fuentes: [Expo: FCM directo](https://docs.expo.dev/push-notifications/sending-notifications-custom/), [Expo: configuración Android de FCM](https://docs.expo.dev/push-notifications/fcm-credentials/), [Firebase: precios](https://firebase.google.com/pricing), ficha CU40 del anteproyecto vigente y skill `faltauno-desarrollo`.
