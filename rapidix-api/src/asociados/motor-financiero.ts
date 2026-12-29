import {
  EstadoPago,
  EtiquetaMovimiento,
  MetodoPago,
  Prisma,
  TipoGanancia,
  TipoMovimientoBilletera,
  UnidadCalculo,
} from '@prisma/client';
import { importeDeLinea } from '../catalogo/precios';
import { PedidoPorCobrar, saldoDelPedido } from '../pedidos/cxc';
import { efecto } from './cuenta';
import { calcularComision, Condiciones } from './ganancias';
import { gananciaDeLinea } from './ordenes';

/**
 * Reglas de cargo y abono por modelo financiero (spec 05, 9). Funciones puras:
 * dicen que movimientos salen de una operacion; los escribe el libro.
 *
 * El modelo lo lleva cada producto, no su categoria: una categoria nueva
 * funciona eligiendo uno de estos.
 */

type Decimal = Prisma.Decimal;
const CERO = new Prisma.Decimal(0);
const { ABONO, CARGO } = TipoMovimientoBilletera;

interface Modelo {
  /** La mercancia es suya: se queda la venta y paga comision (9.1). */
  vendeLoSuyo?: true;
  /** El lo pide desde su panel y lo ejecuta la plataforma (9.2 y 9.3). */
  porOperacion?: true;
  /** El trabajo se paga cuando la plataforma lo valida (9.6 B). */
  seValida?: true;
  /** No tiene sentido sin que el administrador fije la comision. */
  exigeComision?: true;
  /** Solo para servicios: no hay mercancia de la Tienda que lo use. */
  soloServicios?: true;
}

const MODELOS: Record<string, Modelo> = {
  VENTA_PROPIA: { vendeLoSuyo: true, exigeComision: true },
  PREPAGO_BONIFICACION: { porOperacion: true, soloServicios: true },
  PAGO_SERVICIO: { porOperacion: true, exigeComision: true, soloServicios: true },
  REMUNERACION_PRODUCTO: {},
  REMUNERACION_ENTREGA: {},
  TRAMITE_FONDEO: { soloServicios: true },
  TRAMITE_VENTA: { seValida: true, soloServicios: true },
};

/** Un modelo que no se conoce paga la remuneracion configurada y nada mas. */
export const modeloDe = (clave: string | null): Modelo => MODELOS[clave ?? ''] ?? {};

export const MODELOS_POR_OPERACION = Object.keys(MODELOS).filter((m) => MODELOS[m].porOperacion);

/** Por que esas condiciones no le sirven a ese producto; null si le sirven. */
export function motivoModeloInvalido(
  c: Pick<Condiciones, 'modeloFinanciero' | 'valorGanancia' | 'valorComisionPlataforma'>,
  producto: { enTienda: boolean; permiteAsignacion: boolean },
): string | null {
  const m = modeloDe(c.modeloFinanciero);
  if (m.exigeComision && !c.valorComisionPlataforma) {
    return 'Ese modelo necesita la comisión de la plataforma.';
  }
  if (m.vendeLoSuyo && !c.valorGanancia.isZero()) {
    return 'En una venta del asociado no se le paga ganancia: se queda con su venta menos la comisión.';
  }
  if (m.soloServicios && producto.enTienda) return 'Ese modelo es solo para servicios.';
  if (m.porOperacion && producto.permiteAsignacion) {
    return 'Las recargas y los pagos de servicios no se asignan: los pide el asociado desde su panel.';
  }
  return null;
}

// ------------------------------------------------------------------
// Lo que deja una linea
// ------------------------------------------------------------------

export interface CuentasDeLinea {
  /** Lo que la plataforma le abona. Cero en una venta suya. */
  ganancia: Decimal;
  /** Lo que la plataforma le cobra. */
  comision: Decimal;
  /** Lo que al final le queda: es lo que se le ensena antes de aceptar. */
  neto: Decimal;
}

const importeDe = (l: { precioUnitario: Decimal; cantidad: number }): Decimal =>
  importeDeLinea(l.precioUnitario, l.cantidad);

export function cuentasDeLinea(
  c: Condiciones,
  linea: { cantidad: number; precioUnitario: Decimal; costoBase: Decimal },
): CuentasDeLinea {
  const importe = importeDe(linea);
  const porUnidad = c.unidadCalculo === UnidadCalculo.UNIDAD_ENTREGADA;
  const comision = calcularComision(c, { importe, unidades: porUnidad ? linea.cantidad : 1 });
  if (modeloDe(c.modeloFinanciero).vendeLoSuyo) {
    return { ganancia: CERO, comision, neto: importe.minus(comision) };
  }
  // La que se calcula sobre el deposito ya se pago al depositar (9.2).
  const ganancia = c.baseCalculo === 'IMPORTE_DEPOSITADO' ? CERO : gananciaDeLinea(c, linea);
  return { ganancia, comision, neto: ganancia.minus(comision) };
}

// ------------------------------------------------------------------
// Movimientos
// ------------------------------------------------------------------

export interface Asiento {
  /** Distingue los de una misma operacion en la clave de idempotencia. */
  parte: string;
  tipo: TipoMovimientoBilletera;
  etiqueta: Exclude<EtiquetaMovimiento, 'REVERSION'>;
  concepto: string;
  monto: Decimal;
  plataformaClave: string;
  productoId?: string;
  reglaId?: string | null;
  baseCalculo?: Decimal;
  porcentaje?: Decimal;
  valorComision?: Decimal;
}

export interface LineaAceptada {
  id: string;
  productoId: string;
  nombre: string;
  cantidad: number;
  precioUnitario: Decimal;
  plataformaClave: string;
  /** Congelados al aceptar (4.3). */
  reglaId: string | null;
  ganancia: Decimal;
  comision: Decimal;
  regla: Condiciones | null;
}

const conImporte = (asientos: Asiento[]): Asiento[] => asientos.filter((a) => !a.monto.isZero());

function deComision(l: LineaAceptada): Asiento {
  const esPorcentaje = l.regla?.tipoComisionPlataforma === TipoGanancia.PORCENTAJE;
  return {
    parte: `${l.id}:comision`,
    tipo: CARGO,
    etiqueta: 'COMISION',
    concepto: `Comisión por ${l.cantidad} × ${l.nombre}`,
    monto: l.comision,
    plataformaClave: l.plataformaClave,
    productoId: l.productoId,
    reglaId: l.reglaId,
    baseCalculo: importeDe(l),
    porcentaje: esPorcentaje ? (l.regla?.valorComisionPlataforma ?? undefined) : undefined,
    valorComision: l.comision,
  };
}

function deGanancia(l: LineaAceptada): Asiento {
  const esPorcentaje = l.regla?.tipoGanancia === TipoGanancia.PORCENTAJE;
  return {
    parte: `${l.id}:ganancia`,
    tipo: ABONO,
    etiqueta: 'GANANCIA',
    concepto: `Ganancia por ${l.cantidad} × ${l.nombre}`,
    monto: l.ganancia,
    plataformaClave: l.plataformaClave,
    productoId: l.productoId,
    reglaId: l.reglaId,
    baseCalculo: importeDe(l),
    porcentaje: esPorcentaje ? l.regla?.valorGanancia : undefined,
  };
}

/**
 * Lo que genera una orden terminada (9.1, 9.4, 9.5 y 9.6).
 *
 * `cobrado` es el efectivo que el asociado le recibio al cliente. De ahi solo
 * es suyo lo que vendio el: lo demas es de la plataforma y se le carga, y si
 * cobro de menos (pago la plataforma, un cupon, el saldo del cliente) se le
 * debe la diferencia.
 */
export function asientosDeOrden(orden: {
  folio: string;
  plataformaClave: string;
  cobrado: Decimal;
  lineas: LineaAceptada[];
}): Asiento[] {
  const suyo = orden.lineas
    .filter((l) => modeloDe(l.regla?.modeloFinanciero ?? null).vendeLoSuyo)
    .reduce((s, l) => s.plus(importeDe(l)), CERO);
  const ajeno = orden.cobrado.minus(suyo);
  const cobro: Asiento = ajeno.isNegative()
    ? {
        parte: 'cobro',
        tipo: ABONO,
        etiqueta: 'PAGO_PRODUCTO',
        concepto: `Parte de tu venta ${orden.folio} que cobró la plataforma`,
        monto: ajeno.negated(),
        plataformaClave: orden.plataformaClave,
      }
    : {
        parte: 'cobro',
        tipo: CARGO,
        etiqueta: 'COBRO_CLIENTE',
        concepto: `Dinero de la plataforma que cobraste en ${orden.folio}`,
        monto: ajeno,
        plataformaClave: orden.plataformaClave,
      };
  return conImporte([cobro, ...orden.lineas.flatMap((l) => [deComision(l), deGanancia(l)])]);
}

// ------------------------------------------------------------------
// Exposicion (12)
// ------------------------------------------------------------------

type ProductoConCondiciones = {
  [K in keyof Condiciones]: Condiciones[K] | null;
};

/** Las condiciones vigentes de un producto; null si no esta configurado. */
export function condicionesDe(p: ProductoConCondiciones): Condiciones | null {
  const { tipoGanancia, valorGanancia, unidadCalculo, modeloFinanciero } = p;
  if (!tipoGanancia || !valorGanancia || !unidadCalculo || !modeloFinanciero) return null;
  return {
    tipoGanancia,
    valorGanancia,
    unidadCalculo,
    modeloFinanciero,
    baseCalculo: p.baseCalculo,
    tipoComisionPlataforma: p.tipoComisionPlataforma,
    valorComisionPlataforma: p.valorComisionPlataforma,
  };
}

/** Lo que dice cuanto efectivo pasa por las manos del asociado. */
interface OrdenConCobro {
  cobraAsociado: boolean;
  pedido: (PedidoPorCobrar & { metodoPago: MetodoPago; estadoPago: EstadoPago }) | null;
  lineas: { precioUnitario: Decimal; cantidad: number }[];
}

export interface LineaPorAceptar {
  id: string;
  productoId: string;
  nombre: string;
  cantidad: number;
  precioUnitario: Decimal;
  producto: ProductoConCondiciones & { precioCosto: Decimal };
}

export interface OrdenPorAceptar extends OrdenConCobro {
  lineas: LineaPorAceptar[];
}

/** Efectivo que el asociado le cobra al cliente; cero si ya pago o es a credito. */
export function efectivoPorCobrar(o: OrdenConCobro): Decimal {
  if (o.pedido) {
    return o.pedido.metodoPago === MetodoPago.EFECTIVO &&
      o.pedido.estadoPago === EstadoPago.PAGO_PENDIENTE
      ? saldoDelPedido(o.pedido)
      : CERO;
  }
  return o.cobraAsociado ? o.lineas.reduce((s, l) => s.plus(importeDe(l)), CERO) : CERO;
}

/**
 * Cuanto le va a restar a su cuenta terminar la orden: cargos menos abonos de
 * los mismos movimientos que saldran. Cero si le suma o la deja igual.
 */
export function exposicionDe(cobrado: Decimal, lineas: LineaAceptada[]): Decimal {
  const neto = asientosDeOrden({ folio: '', plataformaClave: '', cobrado, lineas }).reduce(
    // Al centavo, como los escribe el libro.
    (s, a) => s.plus(efecto(a.tipo, a.monto.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP))),
    CERO,
  );
  return Prisma.Decimal.max(neto.negated(), 0);
}

/** La misma cuenta antes de aceptar, con las condiciones de hoy. */
export function exposicionHoy(o: OrdenPorAceptar): Decimal {
  const lineas = o.lineas.map((l): LineaAceptada => {
    const regla = condicionesDe(l.producto);
    const cuentas = regla && cuentasDeLinea(regla, { ...l, costoBase: l.producto.precioCosto });
    return {
      ...l,
      plataformaClave: '',
      reglaId: null,
      regla,
      ganancia: cuentas?.ganancia ?? CERO,
      comision: cuentas?.comision ?? CERO,
    };
  });
  return exposicionDe(efectivoPorCobrar(o), lineas);
}

/** Lo que cuesta una recarga o un recibo, al pedirlo (9.2 y 9.3). */
export function cargosDeOperacion(l: LineaAceptada, costo: Decimal, destino: string): Asiento[] {
  return conImporte([
    {
      parte: 'costo',
      tipo: CARGO,
      etiqueta: 'COSTO_SERVICIO',
      concepto: `${l.nombre} · ${destino}`,
      monto: costo,
      plataformaClave: l.plataformaClave,
      productoId: l.productoId,
      reglaId: l.reglaId,
      baseCalculo: importeDe(l),
    },
    deComision(l),
  ]);
}

/** Lo que gana por ella, ya que la plataforma la ejecuto. */
export const abonosDeOperacion = (l: LineaAceptada): Asiento[] => conImporte([deGanancia(l)]);

/** Un deposito validado: su importe y, aparte, su bonificacion (9.2). */
export function asientosDeDeposito(d: {
  importe: Decimal;
  plataformaClave: string;
  productoId: string;
  reglaId: string | null;
  porcentaje: Decimal | null;
}): Asiento[] {
  const comun = {
    tipo: ABONO,
    plataformaClave: d.plataformaClave,
    productoId: d.productoId,
    reglaId: d.reglaId,
  };
  return conImporte([
    {
      ...comun,
      parte: 'deposito',
      etiqueta: 'FONDEO',
      concepto: 'Depósito recibido',
      monto: d.importe,
    },
    {
      ...comun,
      parte: 'bonificacion',
      etiqueta: 'BONIFICACION',
      concepto: `Bonificación del ${d.porcentaje?.toString() ?? 0}% de tu depósito`,
      monto: d.importe
        .mul(d.porcentaje ?? 0)
        .div(100)
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
      baseCalculo: d.importe,
      porcentaje: d.porcentaje ?? undefined,
    },
  ]);
}
