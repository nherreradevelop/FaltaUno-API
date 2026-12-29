const seguridad = [{ sesion: [] }];
const actividad = { name: 'actividadId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };
const errores = {
  400: { description: 'Mensaje vacío/extenso, UUID o cursores inválidos.' },
  401: { description: 'Sesión inválida.' },
  403: { description: 'SIN_ACCESO_CHAT: no participa actualmente.' },
  404: { description: 'Actividad inexistente.' },
  409: { description: 'CHAT_SOLO_LECTURA o ENVIO_REUTILIZADO.' },
  503: { description: 'Error técnico. Conservar texto e idEnvioCliente para reintentar.' },
};
const mensaje = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    actividadId: { type: 'string', format: 'uuid' },
    emisorId: { type: 'string', nullable: true },
    esPropio: { type: 'boolean' },
    contenido: { type: 'string' },
    secuencia: { type: 'integer' },
    enviadoEn: { type: 'string', format: 'date-time' },
  },
};
const json = (schema: unknown) => ({ content: { 'application/json': { schema } } });
export const rutasSwaggerChatActividad = {
  '/actividades/{actividadId}/chat': {
    get: {
      tags: ['Mensajería'],
      security: seguridad,
      summary: 'CU16: historial grupal, 20 mensajes cronológicos. Acceso por participación vigente.',
      parameters: [
        actividad,
        ...['antesDe', 'despuesDe'].map((name) => ({
          name,
          in: 'query',
          schema: { type: 'integer', minimum: name === 'antesDe' ? 1 : 0 },
        })),
      ],
      responses: {
        200: {
          description:
            'Incluye estado, límite y retención. Al vencer el plazo devuelve historial vacío, aunque la limpieza física esté pendiente.',
          ...json({
            type: 'object',
            properties: {
              actividadId: { type: 'string', format: 'uuid' },
              nombre: { type: 'string' },
              soloLectura: { type: 'boolean' },
              maxCaracteres: { type: 'integer' },
              retencionMeses: { type: 'integer', minimum: 1 },
              historialVenceEn: { type: 'string', format: 'date-time', nullable: true },
              historialVencido: { type: 'boolean' },
              mensajes: {
                type: 'array',
                items: {
                  ...mensaje,
                  properties: {
                    ...mensaje.properties,
                    emisor: {
                      type: 'object',
                      properties: {
                        id: { type: 'string', nullable: true },
                        nombre: { type: 'string' },
                        fotoUrl: { type: 'string', nullable: true },
                      },
                    },
                  },
                },
              },
              antesDe: { type: 'integer', nullable: true },
              despuesDe: { type: 'integer', nullable: true },
            },
          }),
        },
        ...errores,
      },
    },
  },
  '/actividades/{actividadId}/chat/mensajes': {
    post: {
      tags: ['Mensajería'],
      security: seguridad,
      parameters: [actividad],
      summary: 'CU16: envío idempotente; solo participantes, actividades programadas o iniciadas.',
      requestBody: {
        required: true,
        ...json({
          type: 'object',
          required: ['contenido', 'idEnvioCliente'],
          properties: {
            contenido: { type: 'string', description: 'Texto no vacío. Límite Unicode configurable, informado por historial.' },
            idEnvioCliente: { type: 'string', format: 'uuid' },
          },
        }),
      },
      responses: {
        201: { description: 'Mensaje persistido.', ...json(mensaje) },
        200: { description: 'Reintento confirmado, sin duplicar ni volver a notificar.', ...json(mensaje) },
        ...errores,
      },
    },
  },
};
