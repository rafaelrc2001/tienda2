import { SubgrupoAlimento } from '@prisma/client';

/**
 * La categoria cuyos productos salen en la pantalla Alimentos Preparados. La
 * siembra su migracion; el frontend tiene la misma constante.
 */
export const CATEGORIA_ALIMENTOS = 'Alimentos Preparados';

/** Igual que resuelve `CategoriasService`: sin mayusculas ni espacios de sobra. */
export function esCategoriaAlimentos(categoria: string): boolean {
  return categoria.trim().replace(/\s+/g, ' ').toLowerCase() === CATEGORIA_ALIMENTOS.toLowerCase();
}

export interface CamposAlimento {
  descripcion: string | null;
  subgrupo: SubgrupoAlimento | null;
  tiempoPreparacion: number | null;
  proveedorWhatsapp: string | null;
}

/** Lada de Mexico: se antepone a un telefono de 10 digitos, como hace `wa.me`. */
const LADA = '52';

/**
 * El WhatsApp como se guarda: solo digitos y con lada. Se aceptan los 10
 * digitos o con el 52 delante; `undefined` si no da para un numero marcable.
 */
function normalizarWhatsapp(texto: string): string | null | undefined {
  const digitos = texto.replace(/\D/g, '');
  if (!digitos) return null;
  if (digitos.length === 10) return LADA + digitos;
  if (digitos.length === 12 && digitos.startsWith(LADA)) return digitos;
  return undefined;
}

/**
 * Como quedan los campos de platillo segun la categoria del producto.
 *
 * Fuera de Alimentos Preparados se vacian: son campos de platillo, y dejarlos
 * al cambiar de categoria guardaria datos que el panel ya no ensena. Dentro, el
 * subgrupo es obligatorio: sin el, el platillo no saldria en ninguna pestana y
 * nadie entenderia por que. El tiempo y el proveedor son opcionales.
 */
export function camposAlimento(
  categoria: string,
  campos: {
    descripcion?: string | null;
    subgrupo?: SubgrupoAlimento | null;
    tiempoPreparacion?: number | null;
    proveedorWhatsapp?: string | null;
  },
): CamposAlimento | { motivo: string } {
  if (!esCategoriaAlimentos(categoria)) {
    return { descripcion: null, subgrupo: null, tiempoPreparacion: null, proveedorWhatsapp: null };
  }
  if (!campos.subgrupo) return { motivo: 'Elige el subgrupo del platillo' };
  const proveedorWhatsapp = normalizarWhatsapp(campos.proveedorWhatsapp ?? '');
  if (proveedorWhatsapp === undefined) {
    return { motivo: 'El WhatsApp del proveedor debe tener 10 dígitos' };
  }
  return {
    descripcion: campos.descripcion?.trim() || null,
    subgrupo: campos.subgrupo,
    // 0 minutos es lo mismo que no tener tiempo: se guarda null.
    tiempoPreparacion: campos.tiempoPreparacion || null,
    proveedorWhatsapp,
  };
}
