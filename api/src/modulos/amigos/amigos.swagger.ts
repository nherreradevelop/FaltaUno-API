/** Documentación OpenAPI de CU06 – Gestionar lista de amigos. */
const error = (descripcion: string) => ({
  description: descripcion,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
});
const json = (descripcion: string, schema: object) => ({ description: descripcion, content: { 'application/json': { schema } } });
const seguridad = [{ sesion: [] }];
const tags = ['Amigos'];
const pagina = { name: 'pagina', in: 'query', required: false, schema: { type: 'integer', minimum: 1, default: 1 } };
const idDeSolicitud = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };
const sinSesion = error('Sin sesión o sesión vencida (SESION_INVALIDA).');
const solicitudNoDisponible = error(
  'La solicitud no existe, no es tuya o ya no está pendiente (SOLICITUD_NO_DISPONIBLE). No revela cuál de los tres.',
);
const errorInterno = error('ER1: no se pudo completar la operación; no cambió nada y se puede reintentar (ERROR_INTERNO).');

const usuario = {
  type: 'object',
  required: ['id', 'nombre', 'fotoUrl'],
  properties: { id: { type: 'string', format: 'uuid' }, nombre: { type: 'string' }, fotoUrl: { type: 'string', nullable: true } },
};
const amigo = {
  type: 'object',
  required: ['usuario', 'amigosDesde'],
  properties: { usuario, amigosDesde: { type: 'string', format: 'date-time' } },
};
const solicitud = {
  type: 'object',
  required: ['id', 'usuario', 'fechaSolicitud'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    usuario: { ...usuario, description: 'El otro usuario: quien la envió (recibidas) o a quien se envió (enviadas).' },
    fechaSolicitud: { type: 'string', format: 'date-time' },
  },
};
const paginaDe = (nombre: string, elemento: object) => ({
  type: 'object',
  required: [nombre, 'pagina', 'hayMas'],
  properties: { [nombre]: { type: 'array', items: elemento }, pagina: { type: 'integer' }, hayMas: { type: 'boolean' } },
});

/** CU04 v2: relación de amistad que trae el perfil de otro usuario. */
export const esquemaSwaggerAmistadEnPerfil = {
  type: 'object',
  description:
    'Solo en el perfil de otro usuario (CU04 v2). ninguna → "Agregar amigo"; solicitudEnviada → "Solicitud enviada" (cancelable); ' +
    'solicitudRecibida → "<nombre> quiere ser tu amigo" con "Aceptar"; amigos → "Amigos".',
  required: ['relacion', 'solicitudId'],
  properties: {
    relacion: { type: 'string', enum: ['ninguna', 'solicitudEnviada', 'solicitudRecibida', 'amigos'] },
    solicitudId: { type: 'string', format: 'uuid', nullable: true, description: 'Solo con una solicitud pendiente.' },
  },
};

export const rutasSwaggerAmigos = {
  '/amigos': {
    get: {
      tags,
      summary: 'CU06 A3 paso 1 – Lista de amigos, ordenada por nombre, de a 20',
      security: seguridad,
      parameters: [pagina],
      responses: { 200: json('Amigos del usuario.', paginaDe('amigos', amigo)), 400: error('Página inválida.'), 401: sinSesion },
    },
  },
  '/amigos/{usuarioId}': {
    delete: {
      tags,
      summary: 'CU06 A3 paso 5 – Eliminar a un amigo (la confirmación la piden los clientes)',
      description:
        'Borra la amistad para los dos. RN4: más adelante cualquiera puede volver a enviar una solicitud. No se notifica.',
      security: seguridad,
      parameters: [{ name: 'usuarioId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
      responses: {
        204: { description: 'Ya no son amigos.' },
        401: sinSesion,
        404: error('Ya no eran amigos (AMISTAD_NO_DISPONIBLE).'),
        500: errorInterno,
      },
    },
  },
  '/amigos/solicitudes': {
    post: {
      tags,
      summary: 'CU06 FP – Enviar una solicitud de amistad',
      description:
        'Registra la solicitud como pendiente y avisa al destinatario por el CU40 (solicitudAmistadRecibida). ' +
        'RNF-11: hasta 20 solicitudes por hora por usuario.',
      security: seguridad,
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['destinatarioId'],
              properties: { destinatarioId: { type: 'string', format: 'uuid' } },
            },
          },
        },
      },
      responses: {
        201: json('FP paso 6: la solicitud fue enviada.', solicitud),
        400: error('Falta el destinatario o no es válido (DATOS_INVALIDOS).'),
        401: sinSesion,
        403: error('RN1: no podés enviarte una solicitud a vos mismo (SOLICITUD_PROPIA).'),
        404: error('El destinatario no existe o cerró su cuenta (PERFIL_NO_DISPONIBLE).'),
        409: error(
          'E1: ya son amigos (YA_SON_AMIGOS), ya le enviaste una (SOLICITUD_YA_ENVIADA) o él ya te envió una ' +
            '(SOLICITUD_RECIBIDA_PENDIENTE, v2: el cliente vuelve a pedir el perfil para ofrecer "Aceptar").',
        ),
        429: error('RNF-11: demasiadas solicitudes en la última hora (DEMASIADAS_SOLICITUDES).'),
        500: errorInterno,
      },
    },
  },
  '/amigos/solicitudes/recibidas': {
    get: {
      tags,
      summary: 'CU06 A1 y A2 paso 1 – Solicitudes pendientes recibidas, de la más nueva a la más vieja, de a 20',
      security: seguridad,
      parameters: [pagina],
      responses: { 200: json('Solicitudes recibidas.', paginaDe('solicitudes', solicitud)), 401: sinSesion },
    },
  },
  '/amigos/solicitudes/recibidas/cantidad': {
    get: {
      tags,
      summary: 'CU39 RN5 – Cantidad de solicitudes recibidas pendientes (indicador de Amigos)',
      security: seguridad,
      responses: {
        200: json('Cantidad para el indicador.', {
          type: 'object',
          required: ['cantidad'],
          properties: { cantidad: { type: 'integer' } },
        }),
        401: sinSesion,
      },
    },
  },
  '/amigos/solicitudes/enviadas': {
    get: {
      tags,
      summary: 'CU06 A4 paso 1 – Solicitudes pendientes enviadas, de la más nueva a la más vieja, de a 20',
      security: seguridad,
      parameters: [pagina],
      responses: { 200: json('Solicitudes enviadas.', paginaDe('solicitudes', solicitud)), 401: sinSesion },
    },
  },
  '/amigos/solicitudes/{id}/aceptar': {
    post: {
      tags,
      summary: 'CU06 A1 – Aceptar una solicitud recibida',
      description:
        'Los dos quedan como amigos (RN3) y se avisa a quien la envió por el CU40 (solicitudAmistadAceptada). ' +
        'Si ya estaba aceptada responde igual, sin volver a avisar.',
      security: seguridad,
      parameters: [idDeSolicitud],
      responses: { 200: json('El nuevo amigo.', amigo), 401: sinSesion, 404: solicitudNoDisponible, 500: errorInterno },
    },
  },
  '/amigos/solicitudes/{id}/rechazar': {
    post: {
      tags,
      summary: 'CU06 A2 – Rechazar una solicitud recibida (RN5: nunca se notifica)',
      security: seguridad,
      parameters: [idDeSolicitud],
      responses: {
        204: { description: 'La solicitud quedó descartada.' },
        401: sinSesion,
        404: solicitudNoDisponible,
        500: errorInterno,
      },
    },
  },
  '/amigos/solicitudes/{id}': {
    delete: {
      tags,
      summary: 'CU06 A4 – Cancelar una solicitud enviada que nadie respondió',
      security: seguridad,
      parameters: [idDeSolicitud],
      responses: {
        204: { description: 'La solicitud ya no está disponible para aceptar o rechazar.' },
        401: sinSesion,
        404: solicitudNoDisponible,
        409: error('RNF-14: la aceptaron justo antes; ahora son amigos (SOLICITUD_YA_ACEPTADA).'),
        500: errorInterno,
      },
    },
  },
};
