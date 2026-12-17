import { SubgrupoAlimento } from '@prisma/client';

/**
 * La categoria cuyos productos salen en la pantalla Alimentos Preparados. La
 * siembra su migracion; el frontend tiene la misma constante.
 */
export const CATEGORIA_ALIMENTOS = 'Alimentos Preparados';

/** Igual que resuelve `CategoriasService`: sin mayusculas ni espacios de sobra. */
export function esCategoriaAlimentos(categoria: string): boolean {
  return (
    categoria.trim().replace(/\s+/g, ' ').toLowerCase() === CATEGORIA_ALIMENTOS.toLowerCase()
  );
}

export interface CamposAlimento {
  descripcion: string | null;
  subgrupo: SubgrupoAlimento | null;
}

/**
 * Como quedan `descripcion` y `subgrupo` segun la categoria del producto.
 *
 * Fuera de Alimentos Preparados los dos se vacian: son campos de platillo, y
 * dejarlos al cambiar de categoria guardaria datos que el panel ya no ensena.
 * Dentro, el subgrupo es obligatorio: sin el, el platillo no saldria en ninguna
 * pestana y nadie entenderia por que.
 */
export function camposAlimento(
  categoria: string,
  campos: { descripcion?: string | null; subgrupo?: SubgrupoAlimento | null },
): CamposAlimento | { motivo: string } {
  if (!esCategoriaAlimentos(categoria)) return { descripcion: null, subgrupo: null };
  if (!campos.subgrupo) return { motivo: 'Elige el subgrupo del platillo' };
  return { descripcion: campos.descripcion?.trim() || null, subgrupo: campos.subgrupo };
}
