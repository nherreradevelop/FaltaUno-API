import type { Request } from 'express';
import type { Redis } from 'ioredis';
import { limitarIntentos, porUsuarioDeLaSesion } from '../src/comun/middlewares/limitarIntentos';

/** Redis en memoria con lo único que usa el middleware. */
function crearRedis() {
  const contadores = new Map<string, number>();
  const redis = {
    incr: jest.fn(async (clave: string) => {
      const valor = (contadores.get(clave) ?? 0) + 1;
      contadores.set(clave, valor);
      return valor;
    }),
    expire: jest.fn(async () => 1),
  };
  return { redis: redis as unknown as Redis, contadores };
}

const pedido = (cambios: Partial<Request>) => ({ ip: '10.0.0.1', ...cambios }) as Request;

describe('RNF-11 – limitarIntentos', () => {
  it('por defecto cuenta por IP y usa el mensaje genérico', async () => {
    const { redis, contadores } = crearRedis();
    const limitar = limitarIntentos(redis, 'auth', { maximo: 1, ventanaEnMinutos: 10 });
    const siguiente = jest.fn();
    await limitar(pedido({}), {} as never, siguiente);
    await expect(limitar(pedido({}), {} as never, siguiente)).rejects.toMatchObject({
      estado: 429,
      message: 'Hiciste demasiados intentos. Esperá unos minutos y probá de nuevo.',
    });
    expect([...contadores.keys()]).toEqual(['limite:auth:10.0.0.1']);
  });

  it('CU06: por usuario, cuenta aparte a cada usuario aunque compartan IP y usa el mensaje indicado', async () => {
    const { redis, contadores } = crearRedis();
    const limitar = limitarIntentos(
      redis,
      'solicitudes-amistad',
      { maximo: 1, ventanaEnMinutos: 60 },
      { identificar: porUsuarioDeLaSesion, mensaje: 'Enviaste muchas solicitudes de amistad.' },
    );
    const siguiente = jest.fn();
    await limitar(pedido({ usuarioId: 'ana' }), {} as never, siguiente);
    await limitar(pedido({ usuarioId: 'bruno' }), {} as never, siguiente);
    expect(siguiente).toHaveBeenCalledTimes(2);
    await expect(limitar(pedido({ usuarioId: 'ana' }), {} as never, siguiente)).rejects.toMatchObject({
      message: 'Enviaste muchas solicitudes de amistad.',
    });
    expect(redis.expire).toHaveBeenCalledWith('limite:solicitudes-amistad:usuario:ana', 3600);
    expect(contadores.size).toBe(2);
  });
});
