import type { NextFunction, Request, Response } from 'express';
import type { Redis } from 'ioredis';
import { errores } from '../errores';

export interface LimiteDeSolicitudes {
  maximo: number;
  ventanaEnMinutos: number;
}

export interface OpcionesDeLimite {
  /** Contra qué se cuenta. Por defecto, la IP. */
  identificar?: (req: Request) => string;
  /** Mensaje al superar el límite. Por defecto, el genérico de intentos. */
  mensaje?: string;
}

const MENSAJE_POR_DEFECTO = 'Hiciste demasiados intentos. Esperá unos minutos y probá de nuevo.';

/** Cuenta por IP: sirve para endpoints sin sesión, como el login. */
function porIp(req: Request): string {
  return req.ip ?? 'desconocida';
}

/** Cuenta por usuario: va después de requiereSesion (por ejemplo, CU06: solicitudes de amistad por usuario). */
export function porUsuarioDeLaSesion(req: Request): string {
  return `usuario:${req.usuarioId}`;
}

/**
 * RNF-11: limita la cantidad de solicitudes de una misma IP (o del mismo usuario) a un grupo de endpoints sensibles.
 * Ventana fija: el contador arranca con la primera solicitud y vence al terminar la ventana.
 */
export function limitarIntentos(redis: Redis, grupo: string, limite: LimiteDeSolicitudes, opciones: OpcionesDeLimite = {}) {
  const segundosDeVentana = limite.ventanaEnMinutos * 60;
  const identificar = opciones.identificar ?? porIp;
  const mensaje = opciones.mensaje ?? MENSAJE_POR_DEFECTO;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const clave = `limite:${grupo}:${identificar(req)}`;
    const solicitudes = await redis.incr(clave);
    if (solicitudes === 1) {
      await redis.expire(clave, segundosDeVentana);
    }

    if (solicitudes > limite.maximo) {
      throw errores.demasiadosIntentos('DEMASIADAS_SOLICITUDES', mensaje);
    }
    next();
  };
}
