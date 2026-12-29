import type { Request, Response } from 'express';
import { errores } from '../../comun/errores';
import { validar } from '../../comun/validacion';
import {
  aFiltrosDeBusqueda,
  DEPARTAMENTOS,
  esquemaBusqueda,
  esquemaBusquedaUbicacion,
  esquemaCambiarSilencio,
  esquemaClaveIdempotencia,
  esquemaConsultaLugar,
  esquemaConsultaPunto,
  esquemaCrearActividad,
  esquemaIdDeActividad,
  esquemaPaginaParticipantes,
  esquemaParteEstimada,
  esquemaMisActividades,
  esquemaPaginaIniciadas,
  esquemaIdDeParticipante,
  esquemaRemoverParticipante,
  esquemaUnirseActividad,
} from './actividades.dto';
import { actividadNoDisponible, type ActividadesServicio } from './actividades.servicio';
import type { CrearActividadServicio } from './crear-actividad.servicio';
import type { RemoverParticipanteServicio } from './remover-participante.servicio';
import type { UnirseActividadServicio } from './unirse-actividad.servicio';
import type { SalirActividadServicio } from './salir-actividad.servicio';
import { esquemaResolverGasto } from './salir-actividad.dto';
import type { SilenciarActividadServicio } from './silenciar-actividad.servicio';
import type { PronosticoServicio } from '../pronostico/pronostico.servicio';

/**
 * HTTP ↔ servicios de actividades: búsqueda y detalle (CU08, CU09), alta (CU10), incorporación (CU11), silencio (CU20) y remoción (CU31).
 * En todas las rutas, requiereSesion ya completó req.usuarioId.
 */
export class ActividadesControlador {
  constructor(
    private readonly servicio: ActividadesServicio,
    private readonly creacion: CrearActividadServicio,
    private readonly incorporacion: UnirseActividadServicio,
    private readonly silencio: SilenciarActividadServicio,
    private readonly remocion: RemoverParticipanteServicio,
    private readonly salida: SalirActividadServicio,
    private readonly pronostico?: Pick<PronosticoServicio, 'obtenerParaActividad'>,
  ) {}

  /** GET /api/actividades/:id/pronostico – CU15: 'pendiente' mientras n8n no terminó de generarlo. */
  pronosticoDeActividad = async (req: Request, res: Response): Promise<void> => {
    const actividadId = leerIdDeActividad(req);
    if (!this.pronostico) {
      res.json({ estado: 'pendiente' });
      return;
    }
    const estado = await this.pronostico.obtenerParaActividad(actividadId);
    if (!estado) throw actividadNoDisponible();
    res.json(estado);
  };

  /** GET /api/actividades?deportes=1,3&departamentos=Rocha&niveles=intermedio&franjas=manana&desde=…&hasta=…&cupoMaximo=6&lat=…&lng=…&pagina=1 – CU08. */
  buscar = async (req: Request, res: Response): Promise<void> => {
    const datos = validar(esquemaBusqueda, req.query);
    res.json(await this.servicio.buscar(req.usuarioId!, aFiltrosDeBusqueda(datos), datos.pagina));
  };

  /** GET /api/actividades/iniciadas?pagina=1 – CU42. La identidad procede exclusivamente de la sesión. */
  obtenerIniciadas = async (req: Request, res: Response): Promise<void> => {
    const { pagina } = validar(esquemaPaginaIniciadas, req.query);
    res.json(await this.servicio.obtenerIniciadas(req.usuarioId!, pagina));
  };

  /** GET /api/actividades/mias?pagina=1&estado=programada – CU14 FP: la identidad procede exclusivamente de la sesión. */
  obtenerMisActividades = async (req: Request, res: Response): Promise<void> => {
    const { pagina, estado } = validar(esquemaMisActividades, req.query);
    res.json(await this.servicio.obtenerMisActividades(req.usuarioId!, pagina, estado));
  };

  /** GET /api/actividades/departamentos – CU08 A5: opciones del filtro de ubicación. */
  listarDepartamentos = (_req: Request, res: Response): void => {
    res.json(DEPARTAMENTOS);
  };

  /** GET /api/actividades/:id – CU09 FP. */
  obtenerDetalle = async (req: Request, res: Response): Promise<void> => {
    const actividadId = leerIdDeActividad(req);
    res.json(await this.servicio.obtenerDetalle(req.usuarioId!, actividadId));
  };

  /** GET /api/actividades/:id/participantes?pagina=N – CU09 A1. */
  obtenerParticipantes = async (req: Request, res: Response): Promise<void> => {
    const actividadId = leerIdDeActividad(req);
    const { pagina } = validar(esquemaPaginaParticipantes, req.query);
    res.json(await this.servicio.obtenerParticipantes(req.usuarioId!, actividadId, pagina));
  };

  /** GET /api/actividades/opciones – CU10: catálogos y límites del formulario. */
  opciones = async (req: Request, res: Response): Promise<void> => {
    res.json(await this.creacion.opciones(req.usuarioId!));
  };

  /** GET /api/actividades/ubicaciones?texto=…&sesion=… – CU10 E4: sugerencias de Google Maps. */
  buscarUbicaciones = async (req: Request, res: Response): Promise<void> => {
    const consulta = validar(esquemaBusquedaUbicacion, req.query);
    res.json(await this.creacion.buscarUbicaciones(req.usuarioId!, consulta.texto, consulta.sesion));
  };

  /** GET /api/actividades/ubicaciones/punto?lat=…&lng=… – CU10: lugar de un pin en el mapa. */
  resolverPunto = async (req: Request, res: Response): Promise<void> => {
    res.json(await this.creacion.resolverPunto(req.usuarioId!, validar(esquemaConsultaPunto, req.query)));
  };

  /** GET /api/actividades/ubicaciones/detalle?placeId=… – CU10: coordenadas del lugar elegido. */
  detalleUbicacion = async (req: Request, res: Response): Promise<void> => {
    const consulta = validar(esquemaConsultaLugar, req.query);
    res.json(await this.creacion.detalleUbicacion(req.usuarioId!, consulta.placeId));
  };

  /** POST /api/actividades – CU10 FP. Requiere Idempotency-Key (RNF-10). */
  crear = async (req: Request, res: Response): Promise<void> => {
    const datos = validar(esquemaCrearActividad, req.body);
    const clave = validar(esquemaClaveIdempotencia, req.get('Idempotency-Key'));
    res.status(201).json(await this.creacion.crear(req.usuarioId!, clave, datos, req.get('Authorization')!.slice(7)));
  };

  /** POST /api/actividades/:id/participantes – CU11 FP: el usuario de la sesión se une a la actividad. */
  unirse = async (req: Request, res: Response): Promise<void> => {
    const actividadId = leerIdDeActividad(req);
    const datos = validar(esquemaUnirseActividad, req.body);
    res.status(201).json(await this.incorporacion.unirse(req.usuarioId!, actividadId, datos));
  };

  /** GET /api/actividades/:id/parte-estimada?invitados=N – CU11 RN17: cuánto le tocaría a quien se una. */
  parteEstimada = async (req: Request, res: Response): Promise<void> => {
    const actividadId = leerIdDeActividad(req);
    const { invitados } = validar(esquemaParteEstimada, req.query);
    res.json(await this.incorporacion.parteEstimada(actividadId, invitados));
  };

  /** GET /api/actividades/:id/salida – CU12 paso 3: qué falta resolver o cómo quedan los gastos. */
  consultarSalida = async (req: Request, res: Response): Promise<void> => {
    res.json(await this.salida.consultar(req.usuarioId!, leerIdDeActividad(req)));
  };

  /** POST /api/actividades/:id/salida – CU12 pasos 5 a 11. */
  salir = async (req: Request, res: Response): Promise<void> => {
    res.json(await this.salida.salir(req.usuarioId!, leerIdDeActividad(req)));
  };

  /** POST /api/actividades/:id/salida/gastos/:gastoId – CU12 A2: le devolvieron la plata o elimina el gasto. */
  resolverGastoDeSalida = async (req: Request, res: Response): Promise<void> => {
    const actividadId = leerIdDeActividad(req);
    const gastoId = validar(esquemaIdDeActividad, req.params.gastoId);
    res.json(await this.salida.resolverGasto(req.usuarioId!, actividadId, gastoId, validar(esquemaResolverGasto, req.body)));
  };

  /** PUT /api/actividades/:id/silencio – CU20 FP (silenciada: true) y A1 (silenciada: false). */
  cambiarSilencio = async (req: Request, res: Response): Promise<void> => {
    const actividadId = leerIdDeActividad(req);
    const { silenciada } = validar(esquemaCambiarSilencio, req.body);
    res.json(await this.silencio.cambiarSilencio(req.usuarioId!, actividadId, silenciada));
  };

  /** DELETE /api/actividades/:id/participantes/:usuarioId – CU31. Cuerpo opcional: { "motivo": "..." }. */
  removerParticipante = async (req: Request, res: Response): Promise<void> => {
    const actividadId = leerIdDeActividad(req);
    const usuarioIdARemover = leerIdDeParticipante(req);
    const datos = validar(esquemaRemoverParticipante, req.body ?? {});
    res.json(await this.remocion.remover(req.usuarioId!, actividadId, usuarioIdARemover, datos));
  };
}

/** CU31 E1: un id con formato inválido no puede corresponder a ningún participante. */
function leerIdDeParticipante(req: Request): string {
  const idValido = esquemaIdDeParticipante.safeParse(req.params.usuarioId);
  if (!idValido.success) {
    throw errores.conflicto('PARTICIPANTE_NO_ENCONTRADO', 'Esta persona ya no forma parte de la actividad.');
  }
  return idValido.data;
}

/** Un id con formato inválido no puede corresponder a ninguna actividad: se responde como E2. */
function leerIdDeActividad(req: Request): string {
  const idValido = esquemaIdDeActividad.safeParse(req.params.id);
  if (!idValido.success) {
    throw actividadNoDisponible();
  }
  return idValido.data;
}
