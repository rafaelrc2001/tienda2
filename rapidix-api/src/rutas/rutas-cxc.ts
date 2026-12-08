import { EstadoPago, MetodoPago, Prisma, SalidaRutaCxc } from '@prisma/client';
import { PedidoPorCobrar, pagoCabe, saldoDelPedido } from '../pedidos/cxc';

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;

/**
 * Las reglas de una ruta de cobranza (Rutas CXC).
 *
 * Funciones puras, sin base de datos: el servicio junta las filas y decide con
 * estas, igual que el corte de reparto con `dinero-del-corte.ts`. El saldo y el
 * tope del abono son los de CXC (`saldoDelPedido`, `pagoCabe`): un abono en la
 * ruta y un pago en Finanzas miden contra el mismo numero.
 */

/** Lo minimo del pedido que decide si se le puede cobrar en una ruta. */
export interface PedidoDeCobranza extends PedidoPorCobrar {
  estadoPago: EstadoPago;
  /** Desde cuando es cuenta por cobrar; `null` si nunca lo fue. */
  cxcDesde: Date | null;
}

/** Por que no se acepta un abono, con el `code` que viaja en el 409. */
export type RechazoDeAbono = 'MONTO_INVALIDO' | 'NO_ES_CXC' | 'PAGO_EXCEDE_SALDO';

/** Si el pedido es una cuenta por cobrar que todavia debe. */
export function debeTodavia(pedido: PedidoDeCobranza): boolean {
  return (
    pedido.cxcDesde !== null &&
    pedido.estadoPago === EstadoPago.CREDITO &&
    saldoDelPedido(pedido).gt(0)
  );
}

/**
 * Por que no cabe un abono, o `null` si cabe.
 *
 * Se decide en el backend con el pedido bloqueado, no en la pantalla: el saldo
 * pudo bajar desde que el cobrador lo vio (un pago en tienda) y el abono se
 * mide contra lo que se debe **ahora**. Igual al saldo vale y lo salda; mas
 * no, porque lo que sobre no tiene donde quedar escrito. Cero o negativo nunca.
 */
export function rechazoDelAbono(pedido: PedidoDeCobranza, monto: Decimal): RechazoDeAbono | null {
  if (!monto.isFinite() || monto.lte(0)) return 'MONTO_INVALIDO';
  if (!debeTodavia(pedido)) return 'NO_ES_CXC';
  if (!pagoCabe(pedido, monto)) return 'PAGO_EXCEDE_SALDO';
  return null;
}

/**
 * Si un pago registrado fuera de la ruta (en tienda, desde Finanzas -> CXC)
 * saca al pedido de ella: solo cuando lo salda. Un pago parcial lo deja en la
 * ruta y el cobrador ve el saldo nuevo, que se calcula en vivo.
 */
export function salidaPorPagoFuera(saldoTrasPago: Decimal): SalidaRutaCxc | null {
  return saldoTrasPago.isZero() ? SalidaRutaCxc.PAGADO_EN_TIENDA : null;
}

/**
 * Como deja la ruta cada pedido que sigue en ella al cerrarla. El que debe
 * todavia queda NO_COBRADO, y con eso libre para entrar a otra ruta; el que ya
 * no debe, COBRADO.
 */
export function salidaAlCerrar(pedido: PedidoDeCobranza): SalidaRutaCxc {
  return debeTodavia(pedido) ? SalidaRutaCxc.NO_COBRADO : SalidaRutaCxc.COBRADO;
}

/** Como ve el cobrador cada pedido de su ruta. */
export type EstadoEnRuta = 'POR_COBRAR' | 'COBRADO' | 'PAGADO_EN_TIENDA' | 'NO_COBRADO';

/**
 * El estado de un pedido dentro de la ruta, de su fila y de lo que debe.
 *
 * Una fila viva que ya no debe se saldo en la ruta si el cobrador le abono
 * algo; si no le abono nada, se pago por otro lado (p. ej. Finanzas lo marco
 * pagado) y se le ensena como pagado en tienda, para que no vaya a cobrarlo.
 */
export function estadoEnRuta(
  fila: { salidaEn: Date | null; motivo: SalidaRutaCxc | null },
  debe: boolean,
  abonadoEnRuta: Decimal,
): EstadoEnRuta {
  if (fila.salidaEn !== null) {
    if (fila.motivo === SalidaRutaCxc.PAGADO_EN_TIENDA) return 'PAGADO_EN_TIENDA';
    if (fila.motivo === SalidaRutaCxc.NO_COBRADO) return 'NO_COBRADO';
    return 'COBRADO';
  }
  if (debe) return 'POR_COBRAR';
  return abonadoEnRuta.gt(0) ? 'COBRADO' : 'PAGADO_EN_TIENDA';
}

/** Lo que el corte de una ruta CXC dice que se cobro y que se entrega. */
export interface CuentaDeRutaCxc {
  /** Todo lo abonado en la ruta, por cualquier forma de pago. */
  cobrado: Decimal;
  /** Lo que se cobro en efectivo: es lo que el cobrador trae y debe entregar. */
  efectivo: Decimal;
  /** Lo que se cobro por transferencia: no pasa por sus manos. */
  transferencia: Decimal;
}

/**
 * La cuenta del corte: la misma logica que el de reparto, donde solo el
 * efectivo pasa por las manos de quien sale a la calle. La transferencia se
 * suma a lo cobrado pero no a lo que debe entregar.
 */
export function cuentaDeRutaCxc(abonos: { monto: Decimal; metodo: MetodoPago }[]): CuentaDeRutaCxc {
  let efectivo = new Decimal(0);
  let transferencia = new Decimal(0);
  for (const abono of abonos) {
    if (abono.metodo === MetodoPago.EFECTIVO) efectivo = efectivo.add(abono.monto);
    else transferencia = transferencia.add(abono.monto);
  }
  return { cobrado: efectivo.add(transferencia), efectivo, transferencia };
}
