import { EstadoOrden, Prisma, TipoGanancia, UnidadCalculo } from '@prisma/client';
import { Cobertura, cubre, Destino, distanciaKm, Punto } from './cobertura';
import { calcularGanancia, Condiciones } from './ganancias';

/**
 * Reglas de las ordenes de los asociados (spec 05, 7). Funciones puras: las usa
 * el motor para decidir y las pantallas, via la API, para explicar por que.
 */

/** Sin dueno todavia: el pedido sigue esperando quien lo surta. */
export const SIN_DUENO: EstadoOrden[] = [
  EstadoOrden.NUEVA,
  EstadoOrden.DISPONIBLE,
  EstadoOrden.RECHAZADA,
  EstadoOrden.VENCIDA,
];

/** Lo que un asociado puede tomar por su cuenta. */
export const OFRECIDAS: EstadoOrden[] = [EstadoOrden.NUEVA, EstadoOrden.DISPONIBLE];

/** Lo que ocupa su capacidad. */
export const EN_CURSO: EstadoOrden[] = [EstadoOrden.ACEPTADA, EstadoOrden.EN_PROCESO];

/** Lo suyo sin cerrar, tambien lo que espera a la plataforma. */
export const SIN_CERRAR: EstadoOrden[] = [...EN_CURSO, EstadoOrden.POR_VALIDAR];

export interface LineaPedida {
  productoId: string;
  cantidad: number;
}

// ------------------------------------------------------------------
// Quien surte
// ------------------------------------------------------------------

export interface LineaEnBodega extends LineaPedida {
  nombre: string;
  agotado: boolean;
  aptInventario: number;
  /** El producto y su categoria se pueden asignar (4.1 y 7.1). */
  asignable: boolean;
}

/** Bodega no puede con esta linea porque no le alcanza, no porque alguien la apago. */
export function faltaEnBodega(l: LineaEnBodega, cuentaInventario: boolean): boolean {
  if (l.agotado) return l.aptInventario <= 0;
  return cuentaInventario && l.cantidad > l.aptInventario;
}

/**
 * Primero la bodega: solo lo que ella no puede surtir va a los asociados, y va
 * el pedido entero, porque es una sola entrega.
 *
 * - `BODEGA`: lo de siempre, tambien para rechazarlo con sus errores de siempre.
 * - `MIXTO`: falta algo que haria un asociado, junto a algo que solo hace bodega.
 */
export function quienDebeSurtir(
  lineas: LineaEnBodega[],
  cuentaInventario: boolean,
): 'BODEGA' | 'ASOCIADOS' | 'MIXTO' {
  const faltan = lineas.filter((l) => faltaEnBodega(l, cuentaInventario));
  if (faltan.length === 0 || faltan.some((l) => !l.asignable)) return 'BODEGA';
  // Agotado con piezas en piso: alguien lo saco de la venta, y no se vende por otro lado.
  if (lineas.some((l) => l.agotado && !faltan.includes(l))) return 'BODEGA';
  return lineas.every((l) => l.asignable) ? 'ASOCIADOS' : 'MIXTO';
}

// ------------------------------------------------------------------
// Elegibilidad (7.4)
// ------------------------------------------------------------------

/** Un asociado con lo que hace falta para saber si puede con una orden. */
export interface AsociadoEnMotor {
  id: string;
  nombre: string;
  activo: boolean;
  disponible: boolean;
  maxOrdenes: number | null;
  /** Ordenes aceptadas sin terminar. */
  enCurso: number;
  ubicacion: Punto | null;
  /** Null sin cobertura autorizada. */
  cobertura: Cobertura | null;
  /** Categorias y productos activos y autorizados. */
  categorias: Set<string>;
  productos: Set<string>;
  existencias: Map<string, number>;
  /** Cuanto mas se le puede cargar sin pasar de su limite de deuda. */
  credito: Prisma.Decimal;
}

export interface OrdenPorAsignar {
  lineas: (LineaPedida & {
    plataformaClave: string;
    requiereInventario: boolean;
  })[];
  /** Null solo al previsualizar sin direccion: entonces no se mira la zona. */
  destino: Destino | null;
  /**
   * Lo que le restaria a su cuenta (12). Null antes de comprar: todavia no se
   * sabe como paga el cliente, y no se deja de vender por eso.
   */
  exposicion: Prisma.Decimal | null;
}

/** Va al final de los motivos: quien lo recibe puede con todo lo demas. */
export const SIN_CREDITO = 'Pasaría su límite de deuda';

/** Por que este asociado no puede con la orden; null si puede. */
export function motivoNoElegible(a: AsociadoEnMotor, orden: OrdenPorAsignar): string | null {
  if (!a.activo) return 'No está activo';
  if (orden.lineas.some((l) => !a.categorias.has(l.plataformaClave))) {
    return 'No participa en la categoría';
  }
  if (orden.lineas.some((l) => !a.productos.has(l.productoId))) return 'No ofrece el producto';
  if (!a.cobertura || (orden.destino && !cubre(a.cobertura, orden.destino))) {
    return 'Fuera de su cobertura';
  }
  const corto = orden.lineas.some(
    (l) => l.requiereInventario && (a.existencias.get(l.productoId) ?? 0) < l.cantidad,
  );
  if (corto) return 'Sin existencia suficiente';
  if (!a.disponible) return 'No está recibiendo pedidos';
  if (a.maxOrdenes !== null && a.enCurso >= a.maxOrdenes) return 'Llegó a su límite de pedidos';
  // Lo que no le resta nada pasa siempre, aunque ya este en su limite (12.3).
  if (orden.exposicion?.greaterThan(0) && orden.exposicion.greaterThan(a.credito)) {
    return SIN_CREDITO;
  }
  return null;
}

/** Del negocio a la entrega, en linea recta; null si falta una de las dos puntas. */
export function distanciaA(a: AsociadoEnMotor, destino: Destino | null): number | null {
  if (!a.ubicacion || !destino?.punto) return null;
  return Math.round(distanciaKm(a.ubicacion, destino.punto) * 100) / 100;
}

/** Primero el mas cercano; empatados, el que tiene menos trabajo. */
export function porPreferencia(
  a: { distanciaKm: number | null; enCurso: number },
  b: { distanciaKm: number | null; enCurso: number },
): number {
  const lejos = Number.MAX_VALUE;
  return (a.distanciaKm ?? lejos) - (b.distanciaKm ?? lejos) || a.enCurso - b.enCurso;
}

// ------------------------------------------------------------------
// Ganancia
// ------------------------------------------------------------------

/**
 * Lo que gana por una linea. Un monto fijo por pedido, entrega o tramite se
 * reconoce una vez; solo «por unidad entregada» se multiplica.
 */
export function gananciaDeLinea(
  condiciones: Pick<Condiciones, 'tipoGanancia' | 'valorGanancia' | 'baseCalculo'> & {
    unidadCalculo: UnidadCalculo;
  },
  linea: { cantidad: number; precioUnitario: Prisma.Decimal; costoBase: Prisma.Decimal },
): Prisma.Decimal {
  const unaVez =
    condiciones.tipoGanancia === TipoGanancia.MONTO &&
    condiciones.unidadCalculo !== UnidadCalculo.UNIDAD_ENTREGADA;
  return calcularGanancia(condiciones, {
    importe: linea.precioUnitario.mul(linea.cantidad),
    precioVenta: linea.precioUnitario,
    costoBase: linea.costoBase,
    unidades: unaVez ? 1 : linea.cantidad,
  });
}
