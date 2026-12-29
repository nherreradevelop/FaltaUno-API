import { z } from 'zod';

/** Convierte "a,b, c" en ["a", "b", "c"], descartando vacíos. */
function listaSeparadaPorComas(valor: string): string[] {
  return valor
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

const esquemaEnv = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PUERTO: z.coerce.number().int().positive().default(3000),
  CORS_ORIGENES: z.string().default('').transform(listaSeparadaPorComas),

  POSTGRES_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  // RNF-26 / CU40 RN8: notificaciones (y más adelante chats y auditoría)
  MONGO_URL: z.string().min(1),
  MONGO_DB: z.string().min(1).default('faltauno'),
  // CU07 RN4: límite inicial acordado, contado en caracteres Unicode.
  MENSAJERIA_MAX_CARACTERES: z.coerce.number().int().positive().default(2200),
  // CU16 RN5 / RNF-16: meses desde archivado/cancelación; valor inicial alineado con pagos.
  CHAT_ACTIVIDAD_RETENCION_MESES: z.coerce.number().int().min(1).max(1200).default(6),
  // CU40 Android: opcional hasta configurar Firebase. El archivo privado solo existe en el servidor.
  FCM_PROYECTO_ID: z
    .string()
    .regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/)
    .or(z.literal(''))
    .default(''),
  FCM_CREDENCIALES_ARCHIVO: z.string().default(''),

  // CU01 RN4: vencimiento de la sesión
  SESION_DIAS: z.coerce.number().int().positive(),

  // CU01 RN3 / E4: intentos fallidos consecutivos y duración del bloqueo
  LOGIN_MAX_INTENTOS: z.coerce.number().int().positive(),
  LOGIN_BLOQUEO_MINUTOS: z.coerce.number().int().positive(),

  // RNF-11: límite de solicitudes de autenticación por IP
  LIMITE_AUTH_SOLICITUDES: z.coerce.number().int().positive(),
  LIMITE_AUTH_VENTANA_MINUTOS: z.coerce.number().int().positive(),

  // Vacío mientras no se configure el login con Google (ver README)
  GOOGLE_CLIENT_IDS: z.string().default('').transform(listaSeparadaPorComas),

  // CU10: máximo inicial acordado; permite ajustarlo sin cambiar el código.
  ACTIVIDAD_MAX_PARTICIPANTES: z.coerce.number().int().min(2).max(32767).default(20),
  // CU10 E4: destino provisional administrado por el servidor, sin valores geográficos implícitos.
  ACTIVIDAD_DESTINO_PROVISIONAL_LAT: z.string().trim().min(1).pipe(z.coerce.number().min(-90).max(90)),
  ACTIVIDAD_DESTINO_PROVISIONAL_LNG: z.string().trim().min(1).pipe(z.coerce.number().min(-180).max(180)),
  ACTIVIDAD_DESTINO_PROVISIONAL_DEPARTAMENTO: z.string().trim().min(1).max(30),
  IDEMPOTENCIA_HORAS: z.coerce.number().int().positive().default(24),
  // CU15: webhook del workflow B en n8n que devuelve el pronóstico al crear una actividad. Vacío = desactivado.
  N8N_PRONOSTICO_URL: z.string().trim().default(''),
  N8N_PRONOSTICO_TIMEOUT_MS: z.coerce.number().int().positive().default(20000),
  GOOGLE_MAPS_API_KEY: z.string().default(''),
  GOOGLE_MAPS_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  LIMITE_MAPAS_SOLICITUDES_MINUTO: z.coerce.number().int().positive().default(60),
});

export type Config = z.infer<typeof esquemaEnv>;

/** Lee y valida las variables de entorno. Si falta alguna, la API no arranca y dice cuál. */
export function leerConfig(entorno: NodeJS.ProcessEnv = process.env): Config {
  const resultado = esquemaEnv.safeParse(entorno);
  if (!resultado.success) {
    const problemas = resultado.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Variables de entorno inválidas en api/.env -> ${problemas.join('; ')}`);
  }
  return resultado.data;
}
