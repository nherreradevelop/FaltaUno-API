const uuid = { type: 'string', format: 'uuid' };
const actividadId = { in: 'path', name: 'actividadId', required: true, schema: uuid };
const error = { content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
const archivo = { schema: { type: 'string', format: 'binary' } };
const formatos = { 'image/jpeg': archivo, 'image/png': archivo, 'application/pdf': archivo };
const comun = { tags: ['Gastos'], security: [{ sesion: [] }] };

export const rutasSwaggerComprobantes = {
  '/actividades/{actividadId}/comprobantes': {
    post: {
      ...comun,
      summary: 'CU23 y CU26 – Subir un comprobante',
      description:
        'El archivo va en el cuerpo, sin multipart: JPG, PNG o PDF de hasta 5 MB. El id se manda al guardar el gasto o pago.',
      parameters: [actividadId],
      requestBody: { required: true, content: formatos },
      responses: {
        201: {
          description: 'Comprobante guardado, todavía sin asociar.',
          content: {
            'application/json': {
              schema: { type: 'object', required: ['id', 'tipo'], properties: { id: uuid, tipo: { type: 'string' } } },
            },
          },
        },
        400: { ...error, description: 'Formato o tamaño no admitido (DATOS_INVALIDOS).' },
        403: { ...error, description: 'No participa de la actividad.' },
      },
    },
  },
  '/actividades/{actividadId}/comprobantes/{comprobanteId}': {
    get: {
      ...comun,
      summary: 'Ver un comprobante',
      description: 'Solo para participantes; no es una dirección pública.',
      parameters: [actividadId, { in: 'path', name: 'comprobanteId', required: true, schema: uuid }],
      responses: {
        200: { description: 'El archivo.', content: formatos },
        404: { ...error, description: 'COMPROBANTE_NO_DISPONIBLE.' },
      },
    },
  },
};
