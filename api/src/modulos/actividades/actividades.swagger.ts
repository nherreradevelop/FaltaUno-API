const error = {
  description: 'Error tipado.',
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
};
const seguridad = [{ sesion: [] }];
const coordenadas = {
  type: 'object',
  additionalProperties: false,
  required: ['lat', 'lng'],
  properties: { lat: { type: 'number', minimum: -90, maximum: 90 }, lng: { type: 'number', minimum: -180, maximum: 180 } },
};
const ubicacionResuelta = {
  type: 'object',
  required: ['lat', 'lng', 'direccion', 'departamento'],
  properties: { ...coordenadas.properties, direccion: { type: 'string' }, departamento: { type: 'string' } },
};
const respuestaCreada = {
  type: 'object',
  required: [
    'id',
    'nombre',
    'estado',
    'cantidadParticipantes',
    'cuposDisponibles',
    'costoEstimadoCentavos',
    'costoPorPersonaCentavos',
    'destinoProvisional',
  ],
  properties: {
    id: { type: 'string', format: 'uuid' },
    nombre: { type: 'string' },
    estado: { type: 'string', enum: ['programada'] },
    destinoProvisional: { type: 'boolean', description: 'El organizador debe editar posteriormente el destino provisional.' },
    cantidadParticipantes: { type: 'integer' },
    cuposDisponibles: { type: 'integer' },
    costoEstimadoCentavos: { type: 'integer', nullable: true, description: 'Costo TOTAL del traslado, en centésimos.' },
    costoPorPersonaCentavos: {
      type: 'integer',
      nullable: true,
      description: 'Aproximación entre los participantes actuales; no registra gastos ni balances.',
    },
  },
};
const propiedades = {
  nombre: { type: 'string', minLength: 1, maxLength: 100 },
  descripcion: { type: 'string', minLength: 1, maxLength: 1000 },
  deporteId: { type: 'integer', minimum: 1 },
  fechaHoraInicio: { type: 'string', format: 'date-time', description: 'Instante futuro ISO 8601 con zona horaria explícita.' },
  cupoMaximo: {
    type: 'integer',
    minimum: 2,
    description: 'Máximo vigente disponible en GET /actividades/opciones (20 inicialmente).',
  },
  nivel: { type: 'string', enum: ['principiante', 'intermedio', 'avanzado'] },
  origenPlaceId: {
    type: 'string',
    nullable: true,
    description: 'Con vehículo propio, indicar un lugar o usar origenCoordenadas. No combinar ambos. Sin vehículo, es opcional.',
  },
  destinoPlaceId: {
    type: 'string',
    nullable: true,
    description:
      'ID de Google, o null/omitido si se usa destinoCoordenadas. El ID provisional solo se acepta si Maps no está disponible.',
  },
  origenCoordenadas: {
    ...coordenadas,
    description: 'Pin de origen, en lugar de origenPlaceId. La API valida país y departamento.',
  },
  destinoCoordenadas: {
    ...coordenadas,
    description: 'Pin de destino, en lugar de destinoPlaceId. Se conserva el punto seleccionado.',
  },
  tieneVehiculo: { type: 'boolean' },
  lugaresVehiculo: {
    type: 'integer',
    minimum: 0,
    nullable: true,
    description: 'Personas que puede llevar, incluyéndose a sí mismo; null si no tiene vehículo.',
  },
  requiereVehiculo: { type: 'boolean' },
  invitados: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 100 } },
  comprobanteObligatorio: { type: 'boolean', default: false, description: 'CU23 RN11: exige comprobante en cada gasto y pago.' },
  costoEstimadoCentavos: { type: 'integer', minimum: 0, maximum: 999999999999, nullable: true },
};

/** Contrato de CU10; no expone la clave privada de Google ni implementa CU15/CU22. */
export const rutasSwaggerActividades = {
  '/actividades/mias': {
    get: {
      tags: ['Actividades'],
      summary: 'CU14 – Mis actividades programadas e iniciadas',
      description:
        'Incluye las participaciones del usuario autenticado, como organizador o participante. Orden por inicio e ID ascendentes; páginas de 10. No cambia estados ni depende de cupos o filtros de Explorar. Con estado devuelve solo ese estado (la web y la app separan "Próximas actividades" de las iniciadas). Los cupos se cuentan como en Explorar: participaciones más invitados externos.',
      security: seguridad,
      parameters: [
        { in: 'query', name: 'pagina', schema: { type: 'integer', minimum: 1, default: 1 } },
        {
          in: 'query',
          name: 'estado',
          required: false,
          description: 'Sin estado devuelve programadas e iniciadas.',
          schema: { type: 'string', enum: ['programada', 'iniciada'] },
        },
      ],
      responses: {
        200: {
          description: 'Actividades vigentes propias; fechaLimiteGastos es null para programadas.',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['actividades', 'pagina', 'hayMas'],
                properties: {
                  pagina: { type: 'integer' },
                  hayMas: { type: 'boolean' },
                  actividades: {
                    type: 'array',
                    maxItems: 10,
                    items: {
                      type: 'object',
                      required: [
                        'id',
                        'nombre',
                        'deporte',
                        'estado',
                        'fechaHoraInicio',
                        'fechaLimiteGastos',
                        'departamento',
                        'esOrganizador',
                        'cupoMaximo',
                        'cuposOcupados',
                        'cuposLibres',
                      ],
                      properties: {
                        id: { type: 'string', format: 'uuid' },
                        nombre: { type: 'string' },
                        deporte: { $ref: '#/components/schemas/Deporte' },
                        estado: { type: 'string', enum: ['programada', 'iniciada'] },
                        fechaHoraInicio: { type: 'string', format: 'date-time' },
                        fechaLimiteGastos: { type: 'string', format: 'date-time', nullable: true },
                        departamento: { type: 'string' },
                        esOrganizador: { type: 'boolean' },
                        cupoMaximo: { type: 'integer' },
                        cuposOcupados: { type: 'integer', description: 'Participaciones más invitados externos.' },
                        cuposLibres: { type: 'integer', minimum: 0 },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        400: error,
        401: error,
        500: error,
      },
    },
  },
  '/actividades/iniciadas': {
    get: {
      tags: ['Actividades'],
      summary: 'CU42 – Actividades iniciadas del usuario autenticado',
      description:
        'Incluye organizador y participante. Solo estado iniciada, sin filtros de fecha ni cupo. Orden por inicio e ID descendentes, de la más reciente a la más antigua; páginas de 10.',
      security: seguridad,
      parameters: [{ in: 'query', name: 'pagina', schema: { type: 'integer', minimum: 1, default: 1 } }],
      responses: {
        200: {
          description: 'Página de actividades propias; una lista vacía es válida.',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['actividades', 'pagina', 'hayMas'],
                properties: {
                  pagina: { type: 'integer' },
                  hayMas: { type: 'boolean' },
                  actividades: {
                    type: 'array',
                    maxItems: 10,
                    items: {
                      type: 'object',
                      required: [
                        'id',
                        'nombre',
                        'deporte',
                        'estado',
                        'fechaHoraInicio',
                        'fechaLimiteGastos',
                        'departamento',
                        'esOrganizador',
                      ],
                      properties: {
                        id: { type: 'string', format: 'uuid' },
                        nombre: { type: 'string' },
                        deporte: {
                          type: 'object',
                          required: ['id', 'nombre'],
                          properties: { id: { type: 'integer' }, nombre: { type: 'string' } },
                        },
                        estado: { type: 'string', enum: ['iniciada'] },
                        fechaHoraInicio: { type: 'string', format: 'date-time' },
                        fechaLimiteGastos: {
                          type: 'string',
                          format: 'date-time',
                          description: 'Plazo de dominio compartido con CU09.',
                        },
                        departamento: { type: 'string' },
                        esOrganizador: { type: 'boolean' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        400: error,
        401: error,
        500: error,
      },
    },
  },
  '/actividades/opciones': {
    get: {
      tags: ['Actividades'],
      summary: 'CU10 opciones del formulario',
      security: seguridad,
      responses: {
        200: {
          description: 'Deportes activos, niveles, máximo configurable, disponibilidad de mapas y placeholder de pronóstico.',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  deportes: {
                    type: 'array',
                    items: { type: 'object', properties: { id: { type: 'integer' }, nombre: { type: 'string' } } },
                  },
                  niveles: { type: 'array', items: propiedades.nivel },
                  maximoParticipantes: { type: 'integer' },
                  mapasDisponibles: { type: 'boolean' },
                  destinoPorDefecto: {
                    type: 'object',
                    description:
                      'Usar únicamente si Maps no está disponible. Las coordenadas canónicas se resuelven en servidor.',
                    properties: {
                      placeId: { type: 'string' },
                      descripcion: { type: 'string' },
                      lat: { type: 'number' },
                      lng: { type: 'number' },
                      provisional: { type: 'boolean', enum: [true] },
                    },
                  },
                  pronostico: {
                    type: 'object',
                    properties: { disponible: { type: 'boolean', enum: [false] }, mensaje: { type: 'string' } },
                  },
                },
              },
            },
          },
        },
        401: error,
        500: error,
      },
    },
  },
  '/actividades/ubicaciones': {
    get: {
      tags: ['Actividades'],
      summary: 'CU10 sugerencias de Google Maps limitadas a Uruguay',
      security: seguridad,
      parameters: [
        { in: 'query', name: 'texto', required: true, schema: { type: 'string', minLength: 3, maxLength: 200 } },
        {
          in: 'query',
          name: 'sesion',
          required: true,
          schema: { type: 'string', format: 'uuid' },
          description: 'Identificador de la sesión de búsqueda (no de autenticación).',
        },
      ],
      responses: {
        200: {
          description: 'Predicciones del proveedor.',
          content: {
            'application/json': {
              schema: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { placeId: { type: 'string' }, descripcion: { type: 'string' } },
                },
              },
            },
          },
        },
        400: error,
        401: error,
        429: error,
        503: error,
      },
    },
  },
  '/actividades/ubicaciones/punto': {
    get: {
      tags: ['Actividades'],
      summary: 'CU10 validar un pin de Uruguay y obtener una referencia por geocodificación inversa',
      description: 'Conserva las coordenadas del pin. No crea actividades. El alta vuelve a comprobar el punto.',
      security: seguridad,
      parameters: [
        { in: 'query', name: 'lat', required: true, schema: { type: 'number', minimum: -90, maximum: 90 } },
        { in: 'query', name: 'lng', required: true, schema: { type: 'number', minimum: -180, maximum: 180 } },
      ],
      responses: {
        200: {
          description: 'Punto validado con referencia y departamento.',
          content: { 'application/json': { schema: ubicacionResuelta } },
        },
        400: error,
        401: error,
        429: error,
        503: error,
      },
    },
  },
  '/actividades/ubicaciones/detalle': {
    get: {
      tags: ['Actividades'],
      summary: 'CU10 obtener coordenadas de un lugar para centrar el mapa',
      security: seguridad,
      parameters: [{ in: 'query', name: 'placeId', required: true, schema: { type: 'string', minLength: 1, maxLength: 255 } }],
      responses: {
        200: { description: 'Ubicación del lugar validado.', content: { 'application/json': { schema: ubicacionResuelta } } },
        400: error,
        401: error,
        429: error,
        503: error,
      },
    },
  },
  '/actividades': {
    post: {
      tags: ['Actividades'],
      summary: 'CU10 crear actividad con organizador e invitados en una transacción',
      security: seguridad,
      description:
        'La identidad proviene de la sesión. El origen es obligatorio si el organizador tiene vehículo propio y opcional en los demás casos. Los place IDs se resuelven en servidor; el destino provisional solo se acepta si Google Maps no está disponible y queda marcado para edición posterior. Mantener la misma clave y el mismo cuerpo al reintentar un resultado desconocido. La protección dura mientras Redis conserve la reserva (24 horas por defecto). El pronóstico es un placeholder acordado y CU22 queda fuera del alcance.',
      parameters: [
        { in: 'header', name: 'Idempotency-Key', required: true, schema: { type: 'string', pattern: '^[a-zA-Z0-9_-]{16,128}$' } },
      ],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              additionalProperties: false,
              required: Object.keys(propiedades).filter(
                (campo) => !['origenPlaceId', 'destinoPlaceId', 'origenCoordenadas', 'destinoCoordenadas'].includes(campo),
              ),
              properties: propiedades,
              oneOf: [
                {
                  required: ['destinoPlaceId'],
                  properties: { destinoPlaceId: { type: 'string', minLength: 1 } },
                  not: { required: ['destinoCoordenadas'] },
                },
                {
                  required: ['destinoCoordenadas'],
                  properties: { destinoPlaceId: { type: 'string', nullable: true, enum: [null] } },
                },
              ],
            },
          },
        },
      },
      responses: {
        201: {
          description: 'Actividad confirmada; el reintento recupera la misma actividad.',
          content: { 'application/json': { schema: respuestaCreada } },
        },
        400: error,
        401: error,
        409: error,
        429: error,
        500: error,
        503: error,
      },
    },
  },
};

/** CU11 – Unirse a una actividad. Se monta como POST de /actividades/{id}/participantes en swagger.ts. */
export const operacionUnirseActividad = {
  tags: ['Actividades'],
  summary: 'CU11 – Unirse a una actividad',
  description:
    'El usuario de la sesión se une con sus invitados externos; cada uno ocupa un lugar (RN5). La actividad se bloquea durante la operación (RN8). Un reintento después de unirse responde 409 YA_PARTICIPA.',
  security: seguridad,
  parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
  requestBody: {
    required: true,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['tieneVehiculo', 'lugaresVehiculo', 'invitados'],
          properties: {
            tieneVehiculo: { type: 'boolean' },
            lugaresVehiculo: {
              type: 'integer',
              minimum: 0,
              nullable: true,
              description: 'Obligatorio con vehículo propio; null si no tiene vehículo.',
            },
            puntoPartidaPlaceId: {
              type: 'string',
              nullable: true,
              description: 'Opcional (RN10). No combinar con puntoPartidaCoordenadas.',
            },
            puntoPartidaCoordenadas: coordenadas,
            invitados: {
              type: 'array',
              items: { type: 'string', minLength: 1, maxLength: 100 },
              description: 'Nombres de los invitados externos (RN9: hasta completar el cupo).',
            },
          },
        },
      },
    },
  },
  responses: {
    201: {
      description: 'El usuario quedó registrado como participante (FP pasos 7 y 8).',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['actividadId', 'cupoMaximo', 'cuposOcupados', 'cuposLibres'],
            properties: {
              actividadId: { type: 'string', format: 'uuid' },
              cupoMaximo: { type: 'integer' },
              cuposOcupados: { type: 'integer', description: 'Participantes más invitados externos.' },
              cuposLibres: { type: 'integer' },
            },
          },
        },
      },
    },
    400: error,
    401: { ...error, description: 'ER2: sin sesión o sesión vencida (SESION_INVALIDA).' },
    404: { ...error, description: 'La actividad no existe (ACTIVIDAD_NO_DISPONIBLE).' },
    409: {
      ...error,
      description:
        'E1 ACTIVIDAD_COMPLETA, E2 ACTIVIDAD_NO_ADMITE_INCORPORACIONES, E3 ACTIVIDAD_CANCELADA, RN2 YA_PARTICIPA, RN9 LUGARES_INSUFICIENTES.',
    },
    429: error,
    500: { ...error, description: 'ER1: no se pudo registrar la incorporación (ERROR_INTERNO).' },
    503: { ...error, description: 'Google Maps no está disponible para validar el punto de partida.' },
  },
};

/** CU20 – Silenciar actividad (FP) y reactivar notificaciones (A1). Se monta como PUT de /actividades/{id}/silencio. */
export const operacionSilencioActividad = {
  tags: ['Actividades'],
  summary: 'CU20 – Silenciar o reactivar las notificaciones de una actividad',
  description:
    'Guarda la preferencia solo para el usuario de la sesión y esa actividad (RN1). Fija el valor en lugar de alternarlo: repetir la misma solicitud deja el mismo estado (RN7, RNF-10). No cambia la participación (RN4).',
  security: seguridad,
  parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
  requestBody: {
    required: true,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['silenciada'],
          properties: {
            silenciada: { type: 'boolean', description: 'true silencia (FP); false reactiva las notificaciones (A1).' },
          },
        },
      },
    },
  },
  responses: {
    200: {
      description: 'FP paso 7 / A1 paso 4: la preferencia que quedó guardada.',
      content: {
        'application/json': {
          schema: { type: 'object', required: ['silenciada'], properties: { silenciada: { type: 'boolean' } } },
        },
      },
    },
    400: { ...error, description: 'Body inválido (DATOS_INVALIDOS).' },
    401: { ...error, description: 'E1: sin sesión o sesión vencida (SESION_INVALIDA).' },
    404: {
      ...error,
      description: 'E2: la actividad no existe, está cancelada o archivada, o el usuario no participa (ACTIVIDAD_NO_DISPONIBLE).',
    },
    500: { ...error, description: 'ER2: no se pudo guardar la preferencia (ERROR_INTERNO).' },
  },
};

/** CU31 – Remover a un participante. Se monta como DELETE de /actividades/{id}/participantes/{usuarioId} en swagger.ts. */
export const operacionRemoverParticipante = {
  tags: ['Actividades'],
  summary: 'CU31 – Remover a un participante',
  description:
    'Solo el organizador, con la actividad Programada (RN1, RN2). Quita al participante y a sus invitados externos y libera sus cupos (RN4). Es una baja lógica: la participación se conserva con la fecha y el motivo de salida. La actividad se bloquea durante la operación (RNF-14). Después avisa al removido por el CU40, con el motivo si se indicó; si el aviso falla, la remoción se conserva (ER2). Un reintento después de remover responde 409 PARTICIPANTE_NO_ENCONTRADO.',
  security: seguridad,
  parameters: [
    { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
    {
      name: 'usuarioId',
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
      description: 'Id del usuario a remover.',
    },
  ],
  requestBody: {
    required: false,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            motivo: {
              type: 'string',
              nullable: true,
              maxLength: 200,
              description:
                'Opcional (pasos 3 y 4). Vacío cuenta como que no se indicó. Va en la notificación al removido y queda en el histórico de la participación.',
            },
          },
        },
      },
    },
  },
  responses: {
    200: {
      description: 'El participante y sus invitados externos dejaron la actividad (FP pasos 6 y 9).',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['actividadId', 'cupoMaximo', 'cuposOcupados', 'cuposLibres'],
            properties: {
              actividadId: { type: 'string', format: 'uuid' },
              cupoMaximo: { type: 'integer' },
              cuposOcupados: { type: 'integer', description: 'Participantes más invitados externos, después de la remoción.' },
              cuposLibres: { type: 'integer' },
            },
          },
        },
      },
    },
    400: { ...error, description: 'Motivo de más de 200 caracteres (DATOS_INVALIDOS).' },
    401: { ...error, description: 'Sin sesión o sesión vencida (SESION_INVALIDA).' },
    403: { ...error, description: 'RN1: quien pide no es el organizador (SOLO_ORGANIZADOR).' },
    404: { ...error, description: 'La actividad no existe (ACTIVIDAD_NO_DISPONIBLE).' },
    409: {
      ...error,
      description: 'E1 PARTICIPANTE_NO_ENCONTRADO, E2 ACTIVIDAD_NO_ADMITE_CAMBIOS, E3 NO_SE_PUEDE_REMOVER_ORGANIZADOR.',
    },
    500: { ...error, description: 'ER1: no se pudo remover al participante; no cambió nada (ERROR_INTERNO).' },
  },
};
