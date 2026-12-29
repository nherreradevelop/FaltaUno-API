const uuid = { type: 'string', format: 'uuid' };
const monto = { type: 'integer', description: 'Centésimos enteros.' };
const error = { content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
const comun = { tags: ['Actividades'], security: [{ sesion: [] }] };
const id = { in: 'path', name: 'id', required: true, schema: uuid };
const lista = (properties: Record<string, unknown>) => ({ type: 'array', items: { type: 'object', properties } });
const situacion = {
  description: 'Qué falta para poder salir y cómo quedan los gastos.',
  content: { 'application/json': { schema: { $ref: '#/components/schemas/SalidaDeActividad' } } },
};
const errores = {
  403: { ...error, description: 'ORGANIZADOR_NO_PUEDE_SALIR.' },
  404: { ...error, description: 'ACTIVIDAD_NO_DISPONIBLE.' },
  409: { ...error, description: 'SALIDA_CON_PENDIENTES o ACTIVIDAD_NO_ADMITE_CAMBIOS.' },
};

export const esquemasSwaggerSalida = {
  SalidaDeActividad: {
    type: 'object',
    properties: {
      estado: { type: 'string', enum: ['programada', 'iniciada'] },
      puedeSalir: { type: 'boolean' },
      gastosPorResolver: { type: 'array', items: { $ref: '#/components/schemas/Gasto' } },
      saldos: lista({ participacionId: uuid, montoCentesimos: monto, debe: { type: 'boolean' } }),
      recalculo: lista({ concepto: { type: 'string' }, antesCentesimos: monto, despuesCentesimos: monto }),
      personasQueQuedan: { type: 'integer' },
    },
  },
};

export const rutasSwaggerSalida = {
  '/actividades/{id}/salida': {
    get: {
      ...comun,
      summary: 'CU12 – Consultar qué falta para salir',
      parameters: [id],
      responses: { 200: situacion, ...errores },
    },
    post: {
      ...comun,
      summary: 'CU12 – Salir de la actividad',
      description:
        'Iniciada: exige saldo cero con todos. Programada: exige no tener gastos pagados. Recalcula los gastos entre todos.',
      parameters: [id],
      responses: { 200: { description: 'Salió de la actividad.' }, ...errores },
    },
  },
  '/actividades/{id}/salida/gastos/{gastoId}': {
    post: {
      ...comun,
      summary: 'CU12 – Resolver un gasto que pagó quien sale',
      description: 'devuelto: el gasto pasa a figurar pagado por quien le devolvió la plata. eliminar: el gasto se borra.',
      parameters: [id, { in: 'path', name: 'gastoId', required: true, schema: uuid }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['accion', 'version'],
              properties: {
                accion: { type: 'string', enum: ['devuelto', 'eliminar'] },
                participacionId: { ...uuid, description: 'Quién le devolvió la plata; solo con devuelto.' },
                version: { type: 'integer', minimum: 1 },
              },
            },
          },
        },
      },
      responses: { 200: situacion, ...errores },
    },
  },
  '/actividades/{id}/parte-estimada': {
    get: {
      ...comun,
      summary: 'CU11 – Cuánto pagaría hoy quien se une',
      parameters: [id, { in: 'query', name: 'invitados', schema: { type: 'integer', minimum: 0 } }],
      responses: {
        200: {
          description: 'Suma de su parte en los gastos entre todos.',
          content: { 'application/json': { schema: { type: 'object', properties: { montoCentesimos: monto } } } },
        },
      },
    },
  },
};
