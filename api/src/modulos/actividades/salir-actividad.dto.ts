import { z } from 'zod';
import type { CambioDeParte, GastoPagado } from '../gastos/reparto.repositorio';
import type { RemocionDto } from './actividades.dto';

/** CU12 A2: qué se hace con un gasto que pagó quien quiere salir. */
export const esquemaResolverGasto = z.discriminatedUnion('accion', [
  z
    .object({
      accion: z.literal('devuelto'),
      /** Quién le devolvió la plata: pasa a figurar como quien pagó. */
      participacionId: z.string().uuid('Elegí quién te devolvió la plata.'),
      version: z.number().int().positive(),
    })
    .strict(),
  z.object({ accion: z.literal('eliminar'), version: z.number().int().positive() }).strict(),
]);
export type DatosResolverGasto = z.infer<typeof esquemaResolverGasto>;

export interface SaldoPendiente {
  participacionId: string;
  montoCentesimos: number;
  /** true: el usuario debe; false: le deben. */
  debe: boolean;
}

/** CU12 paso 3: qué ve el usuario antes de confirmar la salida. */
export interface SalidaDto {
  estado: 'programada' | 'iniciada';
  puedeSalir: boolean;
  /** A2: solo con la actividad Programada. */
  gastosPorResolver: GastoPagado[];
  /** E2 (Iniciada) y E3 (Programada). */
  saldos: SaldoPendiente[];
  /** Paso 4: solo con la actividad Programada. */
  recalculo: CambioDeParte[];
  personasQueQuedan: number;
}

/** Cupos después de salir, igual que en la remoción (CU31). */
export type ResultadoDeSalida = RemocionDto;
