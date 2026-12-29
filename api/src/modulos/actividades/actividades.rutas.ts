import { Router } from 'express';
import { limitarIntentos } from '../../comun/middlewares/limitarIntentos';
import { crearRequiereSesion } from '../../comun/middlewares/requiereSesion';
import type { Contexto } from '../../contexto';
import { GoogleGeocoding } from '../../infra/google-geocoding';
import { GoogleMaps } from '../../infra/google-maps';
import { enTransaccion } from '../../infra/postgres';
import { ActividadesControlador } from './actividades.controlador';
import { ActividadesRepositorio } from './actividades.repositorio';
import { ActividadesServicio } from './actividades.servicio';
import { CrearActividadServicio } from './crear-actividad.servicio';
import { PronosticoServicio } from '../pronostico/pronostico.servicio';
import { crearDestinoProvisional } from './destino-provisional';
import { RemoverParticipanteServicio } from './remover-participante.servicio';
import { UnirseActividadServicio } from './unirse-actividad.servicio';
import { SalirActividadServicio } from './salir-actividad.servicio';
import { GastosRepositorio } from '../gastos/gastos.repositorio';
import { RepartoRepositorio } from '../gastos/reparto.repositorio';
import { SilenciarActividadServicio } from './silenciar-actividad.servicio';
import { IdempotenciaRepositorio } from './idempotencia.repositorio';
import { crearEstadosActividadesServicio } from '../estados-actividades/crear-estados-actividades';

/**
 * Endpoints de actividades, montados en /api/actividades.
 * Todos requieren sesión (CU08 ER3, CU09 precondición 1 y RN6, CU10, CU11 RN1 y ER2, CU20 E1, CU31 precondición 1): sin sesión responden 401 y el cliente lleva al login.
 */
export function crearRutasActividades(contexto: Contexto): Router {
  const { config } = contexto;
  const repositorio = new ActividadesRepositorio(contexto.db);
  const mapas = new GoogleMaps(config.GOOGLE_MAPS_API_KEY, config.GOOGLE_MAPS_TIMEOUT_MS, fetch, contexto.logger);
  const puntos = new GoogleGeocoding(config.GOOGLE_MAPS_API_KEY, config.GOOGLE_MAPS_TIMEOUT_MS, fetch, contexto.logger);
  const enTransaccionDeActividades = <T>(operacion: (repositorio: ActividadesRepositorio) => Promise<T>) =>
    enTransaccion(contexto.db, (tx) => operacion(new ActividadesRepositorio(tx)));
  // CU41 a demanda: el detalle (CU09) y unirse (CU11) pasan a Iniciada una actividad que ya empezó
  const estados = crearEstadosActividadesServicio(contexto.db, contexto.eventosActividades, contexto.logger);
  const pronostico = new PronosticoServicio({
    db: contexto.db,
    fetch,
    urlWebhook: config.N8N_PRONOSTICO_URL,
    timeoutMs: config.N8N_PRONOSTICO_TIMEOUT_MS,
    logger: contexto.logger,
  });
  // CU15: el detalle completa el enlace al pronóstico si la creación no llegó a guardarlo
  const servicio = new ActividadesServicio({ actividades: repositorio, estados, pronostico });
  const creacion = new CrearActividadServicio({
    eventos: contexto.eventosActividades,
    repositorio,
    transaccion: enTransaccionDeActividades,
    mapas,
    puntos,
    idempotencia: new IdempotenciaRepositorio(contexto.redis, config.IDEMPOTENCIA_HORAS),
    maximoParticipantes: config.ACTIVIDAD_MAX_PARTICIPANTES,
    destinoProvisional: crearDestinoProvisional({
      lat: config.ACTIVIDAD_DESTINO_PROVISIONAL_LAT,
      lng: config.ACTIVIDAD_DESTINO_PROVISIONAL_LNG,
      departamento: config.ACTIVIDAD_DESTINO_PROVISIONAL_DEPARTAMENTO,
    }),
    sesiones: contexto.sesiones,
    pronostico,
    logger: contexto.logger,
  });
  const incorporacion = new UnirseActividadServicio({
    transaccion: (operacion) =>
      enTransaccion(contexto.db, (tx) => operacion(new ActividadesRepositorio(tx), new RepartoRepositorio(tx))),
    reparto: new RepartoRepositorio(contexto.db),
    mapas,
    puntos,
    eventos: contexto.eventosActividades,
    logger: contexto.logger,
    estados,
  });
  const silencio = new SilenciarActividadServicio({ actividades: repositorio });
  const remocion = new RemoverParticipanteServicio({
    transaccion: (operacion) =>
      enTransaccion(contexto.db, (tx) =>
        operacion(new ActividadesRepositorio(tx), new GastosRepositorio(tx), new RepartoRepositorio(tx)),
      ),
    eventos: contexto.eventosActividades,
    logger: contexto.logger,
    estados,
  });
  const salida = new SalirActividadServicio({
    transaccion: (operacion) =>
      enTransaccion(contexto.db, (tx) =>
        operacion({
          actividades: new ActividadesRepositorio(tx),
          gastos: new GastosRepositorio(tx),
          reparto: new RepartoRepositorio(tx),
        }),
      ),
    eventos: contexto.eventosActividades,
    logger: contexto.logger,
    estados,
  });
  const controlador = new ActividadesControlador(servicio, creacion, incorporacion, silencio, remocion, salida, pronostico);
  const limiteMapas = limitarIntentos(contexto.redis, 'mapas', {
    maximo: config.LIMITE_MAPAS_SOLICITUDES_MINUTO,
    ventanaEnMinutos: 1,
  });

  const rutas = Router();
  rutas.use(crearRequiereSesion(contexto.sesiones));
  rutas.get('/', controlador.buscar); // CU08
  rutas.post('/', limiteMapas, controlador.crear); // CU10
  // Las rutas con nombre fijo van antes que /:id: si no, "departamentos" u "opciones" se tomarían como el id de una actividad
  rutas.get('/departamentos', controlador.listarDepartamentos); // CU08 A5
  rutas.get('/iniciadas', controlador.obtenerIniciadas); // CU42: antes de /:id
  rutas.get('/mias', controlador.obtenerMisActividades); // CU14: antes de /:id
  rutas.get('/opciones', controlador.opciones); // CU10
  rutas.get('/ubicaciones', limiteMapas, controlador.buscarUbicaciones); // CU10
  rutas.get('/ubicaciones/punto', limiteMapas, controlador.resolverPunto); // CU10
  rutas.get('/ubicaciones/detalle', limiteMapas, controlador.detalleUbicacion); // CU10
  rutas.get('/:id', controlador.obtenerDetalle); // CU09
  rutas.get('/:id/participantes', controlador.obtenerParticipantes); // CU09
  rutas.get('/:id/pronostico', controlador.pronosticoDeActividad); // CU15
  // CU11: limiteMapas porque el punto de partida opcional se valida con Google
  rutas.post('/:id/participantes', limiteMapas, controlador.unirse);
  rutas.get('/:id/parte-estimada', controlador.parteEstimada); // CU11 RN17
  rutas.get('/:id/salida', controlador.consultarSalida); // CU12
  rutas.post('/:id/salida', controlador.salir); // CU12
  rutas.post('/:id/salida/gastos/:gastoId', controlador.resolverGastoDeSalida); // CU12 A2
  rutas.put('/:id/silencio', controlador.cambiarSilencio); // CU20
  rutas.delete('/:id/participantes/:usuarioId', controlador.removerParticipante); // CU31
  return rutas;
}
