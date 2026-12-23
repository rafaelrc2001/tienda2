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

/**
 * Si un pedido mueve el inventario de bodega: con el interruptor
 * `controlInventario` encendido, todos; apagado, solo los de Alimentos
 * Preparados. Los platillos se cuentan desde el primer dia porque se cocinan
 * por porciones: venderlos sin existencia es prometer comida que no hay.
 *
 * Lo usan los dos momentos del pedido —apartar al pedir y sacar del fisico al
 * recolectar o al descargar el camion— para que un platillo no quede con el
 * apartado movido y el fisico sin mover.
 */
export function controlaInventario(controlInventario: boolean, esDeAlimentos: boolean): boolean {
  return controlInventario || esDeAlimentos;
}

/**
 * Los platillos que no alcanzan para un pedido de Alimentos: lo pedido en
 * **todos** los dias contra lo liberado para venta. Se suma la semana entera
 * porque cada dia es un pedido que aparta su parte del mismo saldo: revisar
 * dia por dia dejaria pasar el lunes y reventar el martes.
 *
 * Alimentos no depende del interruptor `controlInventario`: un platillo sin
 * existencia capturada no se vende, y el saldo nunca queda en negativo.
 */
export function faltantesDeAlimentos(
  lineas: { productoId: string; nombre: string; cantidad: number }[],
  existencias: ReadonlyMap<string, number>,
): { productoId: string; nombre: string; pedidas: number; quedan: number }[] {
  const pedidas = new Map<string, { nombre: string; cantidad: number }>();
  for (const l of lineas) {
    const previa = pedidas.get(l.productoId);
    pedidas.set(l.productoId, { nombre: l.nombre, cantidad: (previa?.cantidad ?? 0) + l.cantidad });
  }
  return [...pedidas.entries()]
    .map(([productoId, p]) => ({
      productoId,
      nombre: p.nombre,
      pedidas: p.cantidad,
      quedan: Math.max(existencias.get(productoId) ?? 0, 0),
    }))
    .filter((f) => f.pedidas > f.quedan);
}

/** El mensaje del 409 `SIN_EXISTENCIA_ALIMENTOS`, con lo que queda de cada uno. */
export function mensajeSinExistencia(faltantes: { nombre: string; quedan: number }[]): string {
  const detalle = faltantes
    .map((f) => (f.quedan === 0 ? `${f.nombre} (agotado)` : `${f.nombre} (quedan ${f.quedan})`))
    .join(', ');
  return `No hay suficientes platillos: ${detalle}.`;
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
