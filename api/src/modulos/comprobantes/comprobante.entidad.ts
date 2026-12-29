import { errores } from '../../comun/errores';

/** CU23 RN11 y CU26 RN8: una imagen o un PDF. */
export type TipoComprobante = 'image/jpeg' | 'image/png' | 'application/pdf';
export const MAXIMO_BYTES_COMPROBANTE = 5 * 1024 * 1024;

const FIRMAS: { tipo: TipoComprobante; inicio: number[] }[] = [
  { tipo: 'image/jpeg', inicio: [0xff, 0xd8, 0xff] },
  { tipo: 'image/png', inicio: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { tipo: 'application/pdf', inicio: [0x25, 0x50, 0x44, 0x46, 0x2d] },
];

/** RNF-19: el tipo sale del contenido del archivo, no de lo que declara el cliente. */
export function tipoDeComprobante(contenido: Buffer): TipoComprobante {
  if (contenido.length === 0) throw errores.validacion({ comprobante: 'Elegí un archivo para adjuntar.' });
  if (contenido.length > MAXIMO_BYTES_COMPROBANTE)
    throw errores.validacion({ comprobante: 'El comprobante puede pesar hasta 5 MB.' });
  const firma = FIRMAS.find(({ inicio }) => inicio.every((byte, indice) => contenido[indice] === byte));
  if (!firma) throw errores.validacion({ comprobante: 'El comprobante tiene que ser una imagen JPG o PNG, o un PDF.' });
  return firma.tipo;
}
