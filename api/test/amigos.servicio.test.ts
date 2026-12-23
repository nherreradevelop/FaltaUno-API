import { AppError } from '../src/comun/errores';
import { Observable } from '../src/comun/observable';
import { validar } from '../src/comun/validacion';
import { esquemaNuevaSolicitud, esquemaPaginaAmigos, TAMANO_PAGINA_AMIGOS } from '../src/modulos/amigos/amigos.dto';
import type {
  AmistadCambiada,
  SolicitudAmistadAceptada,
  SolicitudAmistadCancelada,
  SolicitudAmistadEnviada,
} from '../src/modulos/amigos/amigos.eventos';
import { AmigosServicio, type DependenciasAmigos } from '../src/modulos/amigos/amigos.servicio';
import { crearUsuarioGuardado, UsuariosEnMemoria } from './dobles';
import { AmigosEnMemoria, crearAmistadGuardada, type AmistadGuardada } from './dobles-amigos';

const ANA = '11111111-1111-4111-8111-111111111111';
const BRUNO = '22222222-2222-4222-8222-222222222222';
const CARLA = '33333333-3333-4333-8333-333333333333';
const AHORA = new Date('2026-12-19T15:00:00.000Z');

const USUARIOS_DE_LA_LISTA = {
  [ANA]: { id: ANA, nombre: 'Ana Pérez', fotoUrl: null },
  [BRUNO]: { id: BRUNO, nombre: 'Bruno Silva', fotoUrl: 'https://res.cloudinary.com/bruno.jpg' },
  [CARLA]: { id: CARLA, nombre: 'Carla Díaz', fotoUrl: null },
};

/** Espera a que terminen los observadores, que Observable.notificar no espera. */
const esperarObservadores = () => new Promise((resolve) => setImmediate(resolve));

function preparar(guardadas: AmistadGuardada[] = [], cambios: Partial<DependenciasAmigos> = {}) {
  const amigos = new AmigosEnMemoria(guardadas, USUARIOS_DE_LA_LISTA);
  const usuarios = new UsuariosEnMemoria([
    crearUsuarioGuardado({ id: ANA }),
    crearUsuarioGuardado({
      id: BRUNO,
      nombre: 'Bruno Silva',
      email: 'bruno@faltauno.uy',
      fotoUrl: 'https://res.cloudinary.com/bruno.jpg',
    }),
    crearUsuarioGuardado({ id: CARLA, nombre: 'Carla Díaz', email: 'carla@faltauno.uy' }),
  ]);
  const enviadas: SolicitudAmistadEnviada[] = [];
  const aceptadas: SolicitudAmistadAceptada[] = [];
  const cambiadas: AmistadCambiada[] = [];
  const canceladas: SolicitudAmistadCancelada[] = [];
  const alFallar = jest.fn();
  const eventos = {
    solicitudEnviada: new Observable<SolicitudAmistadEnviada>(alFallar),
    solicitudAceptada: new Observable<SolicitudAmistadAceptada>(alFallar),
    solicitudCancelada: new Observable<SolicitudAmistadCancelada>(alFallar),
    amistadCambiada: new Observable<AmistadCambiada>(alFallar),
  };
  eventos.solicitudEnviada.suscribir((e) => void enviadas.push(e));
  eventos.solicitudAceptada.suscribir((e) => void aceptadas.push(e));
  eventos.amistadCambiada.suscribir((e) => void cambiadas.push(e));
  eventos.solicitudCancelada.suscribir((e) => void canceladas.push(e));
  const logger = { error: jest.fn() };

  const servicio = new AmigosServicio({
    amigos,
    transaccion: (operacion) => operacion(amigos),
    usuarios,
    eventos,
    logger,
    ahora: () => AHORA,
    ...cambios,
  });
  return { servicio, amigos, enviadas, aceptadas, cambiadas, canceladas, logger };
}

const pendienteDeAnaABruno = () => crearAmistadGuardada({ id: 'solicitud-1', solicitanteId: ANA, destinatarioId: BRUNO });
const pendienteDeBrunoAAna = () => crearAmistadGuardada({ id: 'solicitud-1', solicitanteId: BRUNO, destinatarioId: ANA });
const amistadAnaBruno = () =>
  crearAmistadGuardada({ id: 'amistad-1', solicitanteId: ANA, destinatarioId: BRUNO, estado: 'aceptada', fechaRespuesta: AHORA });

describe('CU06 – Gestionar lista de amigos', () => {
  describe('FP – Enviar una solicitud de amistad', () => {
    it('FP pasos 3, 4 y 6: registra la solicitud como pendiente y devuelve a quién se envió', async () => {
      const { servicio, amigos } = preparar();
      const solicitud = await servicio.enviarSolicitud(ANA, BRUNO);

      expect(solicitud).toEqual({
        id: 'solicitud-1',
        usuario: { id: BRUNO, nombre: 'Bruno Silva', fotoUrl: 'https://res.cloudinary.com/bruno.jpg' },
        fechaSolicitud: expect.any(String),
      });
      expect(amigos.guardadas).toEqual([
        expect.objectContaining({ solicitanteId: ANA, destinatarioId: BRUNO, estado: 'pendiente' }),
      ]);
    });

    it('FP paso 5: después de guardar emite solicitudAmistadEnviada y avisa el cambio al destinatario', async () => {
      const { servicio, enviadas, cambiadas } = preparar();
      await servicio.enviarSolicitud(ANA, BRUNO);
      await esperarObservadores();

      expect(enviadas).toEqual([{ solicitudId: 'solicitud-1', solicitanteId: ANA, destinatarioId: BRUNO }]);
      expect(cambiadas).toEqual([{ autorId: ANA, otroUsuarioId: BRUNO }]);
    });

    it('RN1: no se puede enviar una solicitud a uno mismo', async () => {
      const { servicio, amigos } = preparar();
      await expect(servicio.enviarSolicitud(ANA, ANA)).rejects.toMatchObject({ estado: 403, codigo: 'SOLICITUD_PROPIA' });
      expect(amigos.guardadas).toHaveLength(0);
    });

    it('Precondición 2: si el destinatario no existe o cerró su cuenta → 404 PERFIL_NO_DISPONIBLE', async () => {
      const { servicio } = preparar();
      await expect(servicio.enviarSolicitud(ANA, '44444444-4444-4444-8444-444444444444')).rejects.toMatchObject({
        estado: 404,
        codigo: 'PERFIL_NO_DISPONIBLE',
      });
    });

    it('E1: si ya son amigos → 409 YA_SON_AMIGOS y no registra otra', async () => {
      const { servicio, amigos, enviadas } = preparar([amistadAnaBruno()]);
      await expect(servicio.enviarSolicitud(BRUNO, ANA)).rejects.toMatchObject({
        estado: 409,
        codigo: 'YA_SON_AMIGOS',
        message: 'Ya sos amigo de Ana Pérez.',
      });
      await esperarObservadores();
      expect(amigos.guardadas).toHaveLength(1);
      expect(enviadas).toHaveLength(0);
    });

    it('E1 / RN2: si ya le envió una solicitud → 409 SOLICITUD_YA_ENVIADA', async () => {
      const { servicio } = preparar([pendienteDeAnaABruno()]);
      await expect(servicio.enviarSolicitud(ANA, BRUNO)).rejects.toMatchObject({
        estado: 409,
        codigo: 'SOLICITUD_YA_ENVIADA',
        message: 'Ya le enviaste una solicitud de amistad a Bruno Silva.',
      });
    });

    it('E1 v2: si el otro ya le había enviado una → 409 SOLICITUD_RECIBIDA_PENDIENTE con "quiere ser tu amigo"', async () => {
      const { servicio, amigos } = preparar([pendienteDeBrunoAAna()]);
      await expect(servicio.enviarSolicitud(ANA, BRUNO)).rejects.toMatchObject({
        estado: 409,
        codigo: 'SOLICITUD_RECIBIDA_PENDIENTE',
        message: 'Bruno Silva quiere ser tu amigo.',
      });
      expect(amigos.guardadas).toHaveLength(1);
    });

    it('RN2 / RNF-14: si el otro envió la suya entre la verificación y el alta, responde E1 sin duplicar', async () => {
      const { servicio, amigos } = preparar();
      // Simula la carrera: la verificación no encuentra nada, pero al insertar ya existe la del otro
      const buscarEntreOriginal = amigos.buscarEntre.bind(amigos);
      let primeraVez = true;
      jest.spyOn(amigos, 'buscarEntre').mockImplementation(async (a, b) => {
        if (primeraVez) {
          primeraVez = false;
          amigos.guardadas.push(pendienteDeBrunoAAna());
          return null;
        }
        return buscarEntreOriginal(a, b);
      });

      await expect(servicio.enviarSolicitud(ANA, BRUNO)).rejects.toMatchObject({ codigo: 'SOLICITUD_RECIBIDA_PENDIENTE' });
      expect(amigos.guardadas).toHaveLength(1);
    });

    it('ER1: si falla la base al registrar, se registra en el log, se relanza y no se emite ningún evento', async () => {
      const { servicio, amigos, logger, enviadas } = preparar();
      jest.spyOn(amigos, 'crearSolicitud').mockRejectedValue(new Error('conexión perdida con PostgreSQL'));

      await expect(servicio.enviarSolicitud(ANA, BRUNO)).rejects.toThrow('conexión perdida con PostgreSQL');
      await esperarObservadores();
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ evento: 'cu06_solicitud_no_registrada', solicitanteId: ANA, destinatarioId: BRUNO }),
        expect.any(String),
      );
      expect(enviadas).toHaveLength(0);
    });

    it('RN4: después de eliminar la amistad se puede volver a enviar una solicitud', async () => {
      const { servicio } = preparar([amistadAnaBruno()]);
      await servicio.eliminarAmigo(ANA, BRUNO);
      await expect(servicio.enviarSolicitud(BRUNO, ANA)).resolves.toMatchObject({ usuario: { id: ANA } });
    });
  });

  describe('A1 – Aceptar una solicitud', () => {
    it('A1 pasos 3 a 5 / RN3: los dos quedan como amigos y devuelve al nuevo amigo', async () => {
      const { servicio, amigos } = preparar([pendienteDeAnaABruno()]);
      const amigo = await servicio.aceptarSolicitud(BRUNO, 'solicitud-1');

      expect(amigo).toEqual({ usuario: { id: ANA, nombre: 'Ana Pérez', fotoUrl: null }, amigosDesde: AHORA.toISOString() });
      expect(amigos.guardadas[0]).toMatchObject({ estado: 'aceptada', fechaRespuesta: AHORA });
      await expect(servicio.listarAmigos(ANA, 1)).resolves.toMatchObject({ amigos: [{ usuario: { id: BRUNO } }] });
      await expect(servicio.listarAmigos(BRUNO, 1)).resolves.toMatchObject({ amigos: [{ usuario: { id: ANA } }] });
      await expect(servicio.listarRecibidas(BRUNO, 1)).resolves.toMatchObject({ solicitudes: [] });
    });

    it('A1 paso 6: emite solicitudAmistadAceptada y avisa el cambio a quien la envió', async () => {
      const { servicio, aceptadas, cambiadas } = preparar([pendienteDeAnaABruno()]);
      await servicio.aceptarSolicitud(BRUNO, 'solicitud-1');
      await esperarObservadores();

      expect(aceptadas).toEqual([{ solicitudId: 'solicitud-1', solicitanteId: ANA, destinatarioId: BRUNO }]);
      expect(cambiadas).toEqual([{ autorId: BRUNO, otroUsuarioId: ANA }]);
    });

    it('A1: quien envió la solicitud no puede aceptarla → 404 SOLICITUD_NO_DISPONIBLE', async () => {
      const { servicio, amigos } = preparar([pendienteDeAnaABruno()]);
      await expect(servicio.aceptarSolicitud(ANA, 'solicitud-1')).rejects.toMatchObject({
        estado: 404,
        codigo: 'SOLICITUD_NO_DISPONIBLE',
      });
      expect(amigos.guardadas[0].estado).toBe('pendiente');
    });

    it('A1: un tercero no puede aceptarla ni saber que existe → 404', async () => {
      const { servicio } = preparar([pendienteDeAnaABruno()]);
      await expect(servicio.aceptarSolicitud(CARLA, 'solicitud-1')).rejects.toMatchObject({ estado: 404 });
    });

    it('A1 / A4 (RNF-14): si la cancelaron antes de aceptarla → 404 SOLICITUD_NO_DISPONIBLE', async () => {
      const { servicio } = preparar();
      await expect(servicio.aceptarSolicitud(BRUNO, 'solicitud-1')).rejects.toMatchObject({ codigo: 'SOLICITUD_NO_DISPONIBLE' });
    });

    it('A1: aceptarla dos veces (por ejemplo, desde dos dispositivos) responde igual y no vuelve a avisar', async () => {
      const { servicio, aceptadas } = preparar([pendienteDeAnaABruno()]);
      await servicio.aceptarSolicitud(BRUNO, 'solicitud-1');
      await expect(servicio.aceptarSolicitud(BRUNO, 'solicitud-1')).resolves.toMatchObject({ usuario: { id: ANA } });
      await esperarObservadores();
      expect(aceptadas).toHaveLength(1);
    });

    it('ER1: si falla la base al aceptar, se registra en el log y no se avisa', async () => {
      const { servicio, amigos, logger, aceptadas } = preparar([pendienteDeAnaABruno()]);
      jest.spyOn(amigos, 'aceptar').mockRejectedValue(new Error('timeout'));

      await expect(servicio.aceptarSolicitud(BRUNO, 'solicitud-1')).rejects.toThrow('timeout');
      await esperarObservadores();
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ evento: 'cu06_aceptacion_no_registrada' }),
        expect.any(String),
      );
      expect(aceptadas).toHaveLength(0);
    });
  });

  describe('A2 – Rechazar una solicitud', () => {
    it('A2 pasos 3 y 4: borra la solicitud y no registra amistad', async () => {
      const { servicio, amigos } = preparar([pendienteDeAnaABruno()]);
      await servicio.rechazarSolicitud(BRUNO, 'solicitud-1');
      expect(amigos.guardadas).toHaveLength(0);
    });

    it('RN5: el rechazo nunca se notifica; solo se actualiza la pantalla del otro', async () => {
      const { servicio, enviadas, aceptadas, cambiadas } = preparar([pendienteDeAnaABruno()]);
      await servicio.rechazarSolicitud(BRUNO, 'solicitud-1');
      await esperarObservadores();
      expect(enviadas).toHaveLength(0);
      expect(aceptadas).toHaveLength(0);
      expect(cambiadas).toEqual([{ autorId: BRUNO, otroUsuarioId: ANA }]);
    });

    it('A2: quien la envió no puede rechazarla → 404', async () => {
      const { servicio, amigos } = preparar([pendienteDeAnaABruno()]);
      await expect(servicio.rechazarSolicitud(ANA, 'solicitud-1')).rejects.toMatchObject({ codigo: 'SOLICITUD_NO_DISPONIBLE' });
      expect(amigos.guardadas).toHaveLength(1);
    });

    it('A2: una solicitud ya aceptada no se puede rechazar → 404 y la amistad sigue', async () => {
      const { servicio, amigos } = preparar([{ ...amistadAnaBruno(), id: 'solicitud-1' }]);
      await expect(servicio.rechazarSolicitud(BRUNO, 'solicitud-1')).rejects.toMatchObject({ codigo: 'SOLICITUD_NO_DISPONIBLE' });
      expect(amigos.guardadas).toHaveLength(1);
    });

    it('ER1: si falla la base, se registra en el log y la solicitud sigue', async () => {
      const { servicio, amigos, logger } = preparar([pendienteDeAnaABruno()]);
      jest.spyOn(amigos, 'eliminar').mockRejectedValue(new Error('timeout'));
      await expect(servicio.rechazarSolicitud(BRUNO, 'solicitud-1')).rejects.toThrow('timeout');
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ evento: 'cu06_rechazo_no_registrado' }),
        expect.any(String),
      );
      expect(amigos.guardadas).toHaveLength(1);
    });
  });

  describe('A3 – Eliminar un amigo', () => {
    it('A3 paso 5: borra la amistad para los dos y avisa el cambio al otro', async () => {
      const { servicio, amigos, cambiadas } = preparar([amistadAnaBruno()]);
      await servicio.eliminarAmigo(BRUNO, ANA);
      await esperarObservadores();
      expect(amigos.guardadas).toHaveLength(0);
      expect(cambiadas).toEqual([{ autorId: BRUNO, otroUsuarioId: ANA }]);
    });

    it('A3: si ya no eran amigos → 404 AMISTAD_NO_DISPONIBLE', async () => {
      const { servicio } = preparar();
      await expect(servicio.eliminarAmigo(ANA, BRUNO)).rejects.toMatchObject({ estado: 404, codigo: 'AMISTAD_NO_DISPONIBLE' });
    });

    it('A3: una solicitud pendiente no se elimina con esta opción (se cancela o se rechaza)', async () => {
      const { servicio, amigos } = preparar([pendienteDeAnaABruno()]);
      await expect(servicio.eliminarAmigo(ANA, BRUNO)).rejects.toMatchObject({ codigo: 'AMISTAD_NO_DISPONIBLE' });
      expect(amigos.guardadas).toHaveLength(1);
    });

    it('ER1: si falla la base, se registra en el log', async () => {
      const { servicio, amigos, logger } = preparar([amistadAnaBruno()]);
      jest.spyOn(amigos, 'eliminarAmistad').mockRejectedValue(new Error('timeout'));
      await expect(servicio.eliminarAmigo(ANA, BRUNO)).rejects.toThrow('timeout');
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ evento: 'cu06_eliminacion_no_registrada' }),
        expect.any(String),
      );
    });
  });

  describe('A4 – Cancelar una solicitud enviada', () => {
    it('A4 paso 3: borra la solicitud y avisa el cambio al destinatario', async () => {
      const { servicio, amigos, cambiadas } = preparar([pendienteDeAnaABruno()]);
      await servicio.cancelarSolicitud(ANA, 'solicitud-1');
      await esperarObservadores();
      expect(amigos.guardadas).toHaveLength(0);
      expect(cambiadas).toEqual([{ autorId: ANA, otroUsuarioId: BRUNO }]);
    });

    it('A4 paso 4 (v3): emite solicitudCancelada para retirar la notificación del destinatario', async () => {
      const { servicio, canceladas } = preparar([pendienteDeAnaABruno()]);
      await servicio.cancelarSolicitud(ANA, 'solicitud-1');
      await esperarObservadores();
      expect(canceladas).toEqual([{ solicitudId: 'solicitud-1', solicitanteId: ANA, destinatarioId: BRUNO }]);
    });

    it('A4: el destinatario no puede cancelarla → 404 y no se retira ninguna notificación', async () => {
      const { servicio, canceladas } = preparar([pendienteDeAnaABruno()]);
      await expect(servicio.cancelarSolicitud(BRUNO, 'solicitud-1')).rejects.toMatchObject({ codigo: 'SOLICITUD_NO_DISPONIBLE' });
      await esperarObservadores();
      expect(canceladas).toHaveLength(0);
    });

    it('A4 / RNF-14: si la aceptaron justo antes → 409 SOLICITUD_YA_ACEPTADA y la amistad sigue', async () => {
      const { servicio, amigos } = preparar([{ ...amistadAnaBruno(), id: 'solicitud-1' }]);
      await expect(servicio.cancelarSolicitud(ANA, 'solicitud-1')).rejects.toMatchObject({
        estado: 409,
        codigo: 'SOLICITUD_YA_ACEPTADA',
      });
      expect(amigos.guardadas).toHaveLength(1);
    });

    it('ER1: si falla la base, se registra en el log', async () => {
      const { servicio, amigos, logger } = preparar([pendienteDeAnaABruno()]);
      jest.spyOn(amigos, 'eliminar').mockRejectedValue(new Error('timeout'));
      await expect(servicio.cancelarSolicitud(ANA, 'solicitud-1')).rejects.toThrow('timeout');
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ evento: 'cu06_cancelacion_no_registrada' }),
        expect.any(String),
      );
    });
  });

  describe('Listas y cantidad', () => {
    it(`A3 paso 1: la lista de amigos va ordenada por nombre y paginada de a ${TAMANO_PAGINA_AMIGOS}`, async () => {
      const usuarios: Record<string, { id: string; nombre: string; fotoUrl: null }> = {};
      const guardadas: AmistadGuardada[] = [];
      for (let i = 1; i <= TAMANO_PAGINA_AMIGOS + 1; i++) {
        const id = `amigo-${String(i).padStart(2, '0')}`;
        usuarios[id] = { id, nombre: `Amigo ${String(i).padStart(2, '0')}`, fotoUrl: null };
        guardadas.push(
          crearAmistadGuardada({
            id: `a-${i}`,
            solicitanteId: ANA,
            destinatarioId: id,
            estado: 'aceptada',
            fechaRespuesta: AHORA,
          }),
        );
      }
      const amigos = new AmigosEnMemoria(guardadas, usuarios);
      const { servicio } = preparar([], { amigos });

      const primera = await servicio.listarAmigos(ANA, 1);
      expect(primera.amigos).toHaveLength(TAMANO_PAGINA_AMIGOS);
      expect(primera.amigos[0].usuario.nombre).toBe('Amigo 01');
      expect(primera).toMatchObject({ pagina: 1, hayMas: true });
      await expect(servicio.listarAmigos(ANA, 2)).resolves.toMatchObject({
        amigos: [{ usuario: { id: 'amigo-21' } }],
        hayMas: false,
      });
    });

    it('A1 y A4 paso 1: recibidas y enviadas muestran al otro usuario de cada solicitud', async () => {
      const { servicio } = preparar([
        pendienteDeAnaABruno(),
        crearAmistadGuardada({ id: 'solicitud-2', solicitanteId: CARLA, destinatarioId: ANA }),
      ]);
      await expect(servicio.listarEnviadas(ANA, 1)).resolves.toEqual({
        solicitudes: [{ id: 'solicitud-1', usuario: USUARIOS_DE_LA_LISTA[BRUNO], fechaSolicitud: expect.any(String) }],
        pagina: 1,
        hayMas: false,
      });
      await expect(servicio.listarRecibidas(ANA, 1)).resolves.toMatchObject({
        solicitudes: [{ id: 'solicitud-2', usuario: { id: CARLA } }],
      });
    });

    it('CU39 RN5: cuenta las solicitudes recibidas pendientes para el indicador', async () => {
      const { servicio } = preparar([
        pendienteDeBrunoAAna(),
        crearAmistadGuardada({ id: 'solicitud-2', solicitanteId: CARLA, destinatarioId: ANA }),
      ]);
      await expect(servicio.contarRecibidas(ANA)).resolves.toEqual({ cantidad: 2 });
      await expect(servicio.contarRecibidas(BRUNO)).resolves.toEqual({ cantidad: 0 });
    });
  });

  describe('Validación de entrada', () => {
    it('FP paso 2: el destinatario es obligatorio y tiene que ser un id válido', () => {
      expect(() => validar(esquemaNuevaSolicitud, {})).toThrow(AppError);
      expect(() => validar(esquemaNuevaSolicitud, { destinatarioId: 'no-es-un-id' })).toThrow(AppError);
      expect(validar(esquemaNuevaSolicitud, { destinatarioId: BRUNO })).toEqual({ destinatarioId: BRUNO });
    });

    it('la página empieza en 1 y por defecto es la primera', () => {
      expect(validar(esquemaPaginaAmigos, {})).toEqual({ pagina: 1 });
      expect(() => validar(esquemaPaginaAmigos, { pagina: '0' })).toThrow(AppError);
    });
  });
});
