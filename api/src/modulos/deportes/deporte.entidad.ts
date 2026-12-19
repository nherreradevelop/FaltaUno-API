/** Deporte del catálogo (diagrama de clases). `icono` es la clave del ícono en la web; null: ícono genérico. */
export class Deporte {
  constructor(
    readonly id: number,
    readonly nombre: string,
    readonly icono: string | null = null,
  ) {}
}
