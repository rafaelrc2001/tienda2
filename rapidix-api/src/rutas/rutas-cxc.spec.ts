import { EstadoPago, MetodoPago, Prisma, SalidaRutaCxc } from '@prisma/client';
import { saldoDelPedido } from '../pedidos/cxc';
import {
  cuentaDeRutaCxc,
  debeTodavia,
  estadoEnRuta,
  PedidoDeCobranza,
  rechazoDelAbono,
  salidaAlCerrar,
  salidaPorPagoFuera,
} from './rutas-cxc';

const D = (n: number | string) => new Prisma.Decimal(n);

/** Una cuenta por cobrar de $100, sin billetera ni pagos: debe $100. */
const cuenta = (cambios: Partial<PedidoDeCobranza> = {}): PedidoDeCobranza => ({
  total: D(100),
  pagadoConBilletera: D(0),
  pagos: [],
  estadoPago: EstadoPago.CREDITO,
  cxcDesde: new Date('2026-12-01T12:00:00Z'),
  ...cambios,
});

describe('rechazoDelAbono', () => {
  it('acepta un abono parcial', () => {
    expect(rechazoDelAbono(cuenta(), D(40))).toBeNull();
  });

  it('acepta un abono igual al saldo (100 de 100)', () => {
    expect(rechazoDelAbono(cuenta(), D(100))).toBeNull();
  });

  it('rechaza un abono mayor al saldo', () => {
    expect(rechazoDelAbono(cuenta(), D('100.01'))).toBe('PAGO_EXCEDE_SALDO');
  });

  it('mide contra el saldo de ahora, no contra el total', () => {
    const conPago = cuenta({ pagos: [{ monto: D(70) }] });
    expect(rechazoDelAbono(conPago, D(30))).toBeNull();
    expect(rechazoDelAbono(conPago, D(31))).toBe('PAGO_EXCEDE_SALDO');
  });

  it('descuenta lo que cubrió la billetera', () => {
    expect(rechazoDelAbono(cuenta({ pagadoConBilletera: D(20) }), D(81))).toBe('PAGO_EXCEDE_SALDO');
  });

  it('rechaza un abono de cero', () => {
    expect(rechazoDelAbono(cuenta(), D(0))).toBe('MONTO_INVALIDO');
  });

  it('rechaza un abono negativo', () => {
    expect(rechazoDelAbono(cuenta(), D(-10))).toBe('MONTO_INVALIDO');
  });

  it('rechaza abonar a un pedido ya pagado (p. ej. en tienda)', () => {
    expect(rechazoDelAbono(cuenta({ estadoPago: EstadoPago.PAGADO }), D(10))).toBe('NO_ES_CXC');
  });

  it('rechaza abonar a un pedido que nunca fue cuenta por cobrar', () => {
    expect(rechazoDelAbono(cuenta({ cxcDesde: null }), D(10))).toBe('NO_ES_CXC');
  });
});

describe('abono parcial', () => {
  it('descuenta el saldo', () => {
    const antes = cuenta();
    const despues = cuenta({ pagos: [{ monto: D(35.5) }] });
    expect(saldoDelPedido(antes).toNumber()).toBe(100);
    expect(saldoDelPedido(despues).toNumber()).toBe(64.5);
    expect(debeTodavia(despues)).toBe(true);
  });

  it('el que iguala el saldo lo deja en cero', () => {
    const saldado = cuenta({ pagos: [{ monto: D(100) }] });
    expect(saldoDelPedido(saldado).toNumber()).toBe(0);
    expect(debeTodavia(saldado)).toBe(false);
  });
});

describe('salidaPorPagoFuera', () => {
  it('un pago en tienda que salda saca al pedido de la ruta', () => {
    expect(salidaPorPagoFuera(D(0))).toBe(SalidaRutaCxc.PAGADO_EN_TIENDA);
  });

  it('un pago en tienda parcial lo deja en la ruta', () => {
    expect(salidaPorPagoFuera(D(25))).toBeNull();
  });
});

describe('salidaAlCerrar', () => {
  it('el no cobrado queda libre para otra ruta', () => {
    expect(salidaAlCerrar(cuenta())).toBe(SalidaRutaCxc.NO_COBRADO);
  });

  it('el cobrado a medias también queda libre: sigue debiendo', () => {
    expect(salidaAlCerrar(cuenta({ pagos: [{ monto: D(60) }] }))).toBe(SalidaRutaCxc.NO_COBRADO);
  });

  it('el saldado sale como cobrado', () => {
    const saldado = cuenta({ pagos: [{ monto: D(100) }], estadoPago: EstadoPago.PAGADO });
    expect(salidaAlCerrar(saldado)).toBe(SalidaRutaCxc.COBRADO);
  });
});

describe('estadoEnRuta', () => {
  const viva = { salidaEn: null, motivo: null };

  it('vivo y debiendo: por cobrar', () => {
    expect(estadoEnRuta(viva, true, D(0))).toBe('POR_COBRAR');
    expect(estadoEnRuta(viva, true, D(20))).toBe('POR_COBRAR');
  });

  it('vivo, saldado y con abonos en la ruta: cobrado', () => {
    expect(estadoEnRuta(viva, false, D(100))).toBe('COBRADO');
  });

  it('vivo y saldado sin abonos en la ruta: se pagó por otro lado', () => {
    expect(estadoEnRuta(viva, false, D(0))).toBe('PAGADO_EN_TIENDA');
  });

  it('salido por pago en tienda: el cobrador lo ve así', () => {
    const fila = { salidaEn: new Date(), motivo: SalidaRutaCxc.PAGADO_EN_TIENDA };
    expect(estadoEnRuta(fila, false, D(0))).toBe('PAGADO_EN_TIENDA');
  });

  it('cerrada la ruta: cobrado o no cobrado según salió', () => {
    expect(
      estadoEnRuta({ salidaEn: new Date(), motivo: SalidaRutaCxc.NO_COBRADO }, true, D(0)),
    ).toBe('NO_COBRADO');
    expect(estadoEnRuta({ salidaEn: new Date(), motivo: SalidaRutaCxc.COBRADO }, false, D(9))).toBe(
      'COBRADO',
    );
  });
});

describe('cuentaDeRutaCxc', () => {
  it('suma lo cobrado y separa lo que se entrega por forma de pago', () => {
    const cuentaCorte = cuentaDeRutaCxc([
      { monto: D(100), metodo: MetodoPago.EFECTIVO },
      { monto: D('35.50'), metodo: MetodoPago.EFECTIVO },
      { monto: D(200), metodo: MetodoPago.TRANSFERENCIA },
    ]);
    expect(cuentaCorte.cobrado.toNumber()).toBe(335.5);
    expect(cuentaCorte.efectivo.toNumber()).toBe(135.5);
    expect(cuentaCorte.transferencia.toNumber()).toBe(200);
  });

  it('sin abonos todo es cero', () => {
    const vacia = cuentaDeRutaCxc([]);
    expect(vacia.cobrado.toNumber()).toBe(0);
    expect(vacia.efectivo.toNumber()).toBe(0);
  });
});
