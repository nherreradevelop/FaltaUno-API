const seguridad = [{ sesion: [] }];
const id = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };
const usuario = { ...id, name: 'usuarioId' };
const cursor = { name: 'cursor', in: 'query', schema: { type: 'string' } };
const mensaje = {
  type: 'object',
  required: ['id', 'conversacionId', 'esPropio', 'contenido', 'secuencia', 'enviadoEn', 'venceEn'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    conversacionId: { type: 'string', format: 'uuid' },
    esPropio: { type: 'boolean' },
    contenido: { type: 'string', maxLength: 2200 },
    secuencia: { type: 'integer' },
    enviadoEn: { type: 'string', format: 'date-time' },
    venceEn: { type: 'string', format: 'date-time' },
  },
};
const json = (schema: unknown) => ({ content: { 'application/json': { schema } } });
const error = {
  description: 'Error tipado: 400 validación, 401 sesión, 404 recurso ajeno/inexistente, 409 conflicto, 503 infraestructura.',
};
const respuesta = (schema: unknown) => ({ description: 'Resultado confirmado.', ...json(schema) });
const objeto = { type: 'object' };

export const rutasSwaggerMensajeria = {
  '/conversaciones': {
    get: {
      tags: ['Mensajería'],
      security: seguridad,
      summary: 'CU07 A1: diez conversaciones por página.',
      parameters: [cursor],
      responses: {
        200: respuesta({
          ...objeto,
          properties: { conversaciones: { type: 'array', items: objeto }, cursor: { type: 'string', nullable: true } },
        }),
        default: error,
      },
    },
  },
  '/conversaciones/no-leidas': {
    get: {
      tags: ['Mensajería'],
      security: seguridad,
      summary: 'CU39: cantidad de conversaciones privadas sin leer.',
      responses: { 200: respuesta({ ...objeto, properties: { cantidad: { type: 'integer' } } }), default: error },
    },
  },
  '/conversaciones/con-usuario/{usuarioId}': {
    get: {
      tags: ['Mensajería'],
      security: seguridad,
      parameters: [usuario],
      summary: 'CU07: abrir sin crear conversación vacía. Devuelve interlocutor, soloLectura y maxCaracteres.',
      responses: { 200: respuesta(objeto), default: error },
    },
  },
  '/conversaciones/con-usuario/{usuarioId}/mensajes': {
    post: {
      tags: ['Mensajería'],
      security: seguridad,
      parameters: [usuario],
      summary: 'CU07 FP: enviar texto inmutable. Reintentar con el mismo idEnvioCliente y cuerpo.',
      requestBody: {
        required: true,
        ...json({
          ...objeto,
          required: ['contenido', 'idEnvioCliente'],
          properties: {
            contenido: { type: 'string', minLength: 1, maxLength: 2200 },
            idEnvioCliente: { type: 'string', format: 'uuid' },
          },
        }),
      },
      responses: {
        201: respuesta(mensaje),
        200: { ...respuesta(mensaje), description: 'Reintento de un envío confirmado: mismo ID, sin duplicar.' },
        default: error,
      },
    },
  },
  '/conversaciones/{id}/mensajes': {
    get: {
      tags: ['Mensajería'],
      security: seguridad,
      summary: 'CU07 FP2: veinte mensajes cronológicos; excluye vencidos. Cursores mutuamente excluyentes.',
      parameters: [
        id,
        ...['antesDe', 'despuesDe'].map((name) => ({
          name,
          in: 'query',
          schema: { type: 'integer', minimum: name === 'antesDe' ? 1 : 0 },
        })),
      ],
      responses: {
        200: respuesta({
          ...objeto,
          properties: {
            conversacion: objeto,
            mensajes: { type: 'array', items: mensaje },
            antesDe: { type: 'integer', nullable: true },
            despuesDe: { type: 'integer', nullable: true },
          },
        }),
        default: error,
      },
    },
  },
  '/conversaciones/{id}/lectura': {
    put: {
      tags: ['Mensajería'],
      security: seguridad,
      parameters: [id],
      summary: 'CU07: avanzar lectura hasta la secuencia efectivamente mostrada en primer plano.',
      requestBody: {
        required: true,
        ...json({ ...objeto, required: ['hasta'], properties: { hasta: { type: 'integer', minimum: 0 } } }),
      },
      responses: { 200: respuesta({ ...objeto, properties: { cantidad: { type: 'integer' } } }), default: error },
    },
  },
};
