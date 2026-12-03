import { EstadoPago, EstadoPedido, MetodoEntrega, MetodoPago, Prisma } from '@prisma/client';
import {
  PedidoDelTurno,
  productosEntregados,
  productosVendidos,
  totalesDelTurno,
} from './corte-de-caja';

const Decimal = Prisma.Decimal;

function pedido(cambios: Partial<Omit<PedidoDelTurno, 'total'>> & { total?: number } = {}) {
  return {
    estado: EstadoPedido.ENTREGADO,
    estadoPago: EstadoPago.PAGADO,
    metodoPago: MetodoPago.EFECTIVO,
    metodoEntrega: MetodoEntrega.TIENDA,
    pagadoConBilletera: new Decimal(0),
    ...cambios,
    total: new Decimal(cambios.total ?? 100),
  } as PedidoDelTurno;
}

describe('productosEntregados', () => {
  const linea = (productoId: string, cantidad: number, importe: number) => ({
    productoId,
    nombre: `Producto ${productoId}`,
    unidad: 'Pz',
    cantidad,
    importe,
  });

  it('suma el mismo producto de varios pedidos entregados', () => {
    const productos = productosEntregados([
      { ...pedido(), items: [linea('b', 2, 20.1), linea('a', 1, 5)] },
      { ...pedido(), items: [linea('b', 3, 30.2)] },
    ]);
    expect(productos.map((p) => p.productoId)).toEqual(['a', 'b']);
    expect(productos[1].cantidad).toBe(5);
    expect(productos[1].importe.toNumber()).toBe(50.3);
  });

  it('deja fuera lo que no se entrego en el mostrador', () => {
    const productos = productosEntregados([
      { ...pedido({ estado: EstadoPedido.CONFIRMADO }), items: [linea('a', 1, 5)] },
      { ...pedido({ metodoEntrega: MetodoEntrega.DOMICILIO }), items: [linea('b', 1, 5)] },
      { ...pedido({ estadoPago: EstadoPago.CANCELADO }), items: [linea('c', 1, 5)] },
      { ...pedido({ estadoPago: EstadoPago.CREDITO }), items: [linea('d', 1, 5)] },
    ]);
    expect(productos.map((p) => p.productoId)).toEqual(['d']);
  });
});

describe('productosVendidos', () => {
  const linea = (productoId: string, cantidad: number) => ({
    productoId,
    nombre: `Producto ${productoId}`,
    unidad: 'Pz',
    cantidad,
    importe: cantidad * 10,
  });

  it('suma por producto y ordena del mas vendido al menos vendido', () => {
    const productos = productosVendidos([
      { ...pedido(), items: [linea('a', 2), linea('b', 1)] },
      { ...pedido(), items: [linea('b', 4), linea('c', 3)] },
    ]);
    expect(productos.map((p) => [p.productoId, p.cantidad])).toEqual([
      ['b', 5],
      ['c', 3],
      ['a', 2],
    ]);
    expect(productos[0].importe.toNumber()).toBe(50);
  });

  it('en un empate de piezas ordena por nombre', () => {
    const productos = productosVendidos([{ ...pedido(), items: [linea('z', 2), linea('m', 2)] }]);
    expect(productos.map((p) => p.productoId)).toEqual(['m', 'z']);
  });

  it('un pedido editado cuenta con la cantidad editada, no con la original', () => {
    // Corregir en el PDV cancela el original y crea otro en el mismo turno.
    const productos = productosVendidos([
      { ...pedido({ estadoPago: EstadoPago.CANCELADO }), items: [linea('a', 10), linea('b', 1)] },
      { ...pedido(), items: [linea('a', 3)] },
    ]);
    expect(productos.map((p) => [p.productoId, p.cantidad])).toEqual([['a', 3]]);
  });

  it('deja fuera los cancelados y cuenta lo vendido aunque no se haya entregado en mostrador', () => {
    const productos = productosVendidos([
      { ...pedido({ estadoPago: EstadoPago.CANCELADO }), items: [linea('cancelado', 9)] },
      {
        ...pedido({ metodoEntrega: MetodoEntrega.DOMICILIO, estado: EstadoPedido.CONFIRMADO }),
        items: [linea('domicilio', 1)],
      },
      { ...pedido({ estadoPago: EstadoPago.CREDITO }), items: [linea('credito', 2)] },
    ]);
    expect(productos.map((p) => p.productoId)).toEqual(['credito', 'domicilio']);
  });

  it('un turno sin pedidos no vendio nada', () => {
    expect(productosVendidos([])).toEqual([]);
  });
});

describe('totalesDelTurno', () => {
  it('un turno sin pedidos esta en ceros', () => {
    const t = totalesDelTurno([]);
    expect(t.pedidos).toBe(0);
    expect(t.ventas.toNumber()).toBe(0);
    expect(t.efectivo.toNumber()).toBe(0);
  });

  it('reparte lo cobrado entre efectivo y transferencia', () => {
    const t = totalesDelTurno([
      pedido({ total: 100 }),
      pedido({ total: 50.5 }),
      pedido({ total: 80, metodoPago: MetodoPago.TRANSFERENCIA }),
    ]);
    expect(t.cobrados).toBe(3);
    expect(t.ventas.toNumber()).toBe(230.5);
    expect(t.efectivo.toNumber()).toBe(150.5);
    expect(t.transferencia.toNumber()).toBe(80);
  });

  it('lo pagado con billetera no cuenta como efectivo', () => {
    const t = totalesDelTurno([pedido({ total: 100, pagadoConBilletera: new Decimal(30) })]);
    expect(t.ventas.toNumber()).toBe(100);
    expect(t.billetera.toNumber()).toBe(30);
    expect(t.efectivo.toNumber()).toBe(70);
  });

  it('el pedido sin entregar no suma y se cuenta como pendiente', () => {
    const t = totalesDelTurno([
      pedido({ estado: EstadoPedido.CONFIRMADO, estadoPago: EstadoPago.PAGO_PENDIENTE }),
    ]);
    expect(t.porEntregar).toBe(1);
    expect(t.cobrados).toBe(0);
    expect(t.efectivo.toNumber()).toBe(0);
  });

  it('el pedido a domicilio se cobra en caja aunque Rutas no lo haya entregado', () => {
    const t = totalesDelTurno([
      pedido({ metodoEntrega: MetodoEntrega.DOMICILIO, estado: EstadoPedido.CONFIRMADO }),
    ]);
    expect(t.aDomicilio).toBe(1);
    expect(t.porEntregar).toBe(0);
    expect(t.cobrados).toBe(1);
    expect(t.efectivo.toNumber()).toBe(100);
  });

  it('el pedido a domicilio que quedo pendiente de pago no suma', () => {
    const t = totalesDelTurno([
      pedido({ metodoEntrega: MetodoEntrega.DOMICILIO, estadoPago: EstadoPago.PAGO_PENDIENTE }),
    ]);
    expect(t.aDomicilio).toBe(1);
    expect(t.ventas.toNumber()).toBe(0);
  });

  it('el cancelado ni suma ni queda pendiente', () => {
    const t = totalesDelTurno([
      pedido({ estado: EstadoPedido.CONFIRMADO, estadoPago: EstadoPago.CANCELADO }),
    ]);
    expect(t.cancelados).toBe(1);
    expect(t.porEntregar).toBe(0);
    expect(t.ventas.toNumber()).toBe(0);
  });

  it('el entregado a credito no dejo dinero en caja', () => {
    const t = totalesDelTurno([pedido({ estadoPago: EstadoPago.CREDITO })]);
    expect(t.cobrados).toBe(0);
    expect(t.efectivo.toNumber()).toBe(0);
  });

  it('lo que salio a credito se cuenta aparte, sin tocar las ventas cobradas', () => {
    const t = totalesDelTurno([
      pedido({ total: 50 }),
      pedido({ total: 80, estadoPago: EstadoPago.CREDITO }),
      pedido({
        total: 40,
        estadoPago: EstadoPago.CREDITO,
        metodoEntrega: MetodoEntrega.DOMICILIO,
        estado: EstadoPedido.CONFIRMADO,
      }),
    ]);
    expect(t.cobrados).toBe(1);
    expect(t.ventas.toNumber()).toBe(50);
    expect(t.efectivo.toNumber()).toBe(50);
    expect(t.aCredito).toBe(2);
    expect(t.credito.toNumber()).toBe(120);
    expect(t.vendidos).toBe(3);
    expect(t.totalVendido.toNumber()).toBe(170);
  });

  it('las formas de pago, credito incluido, suman el total vendido', () => {
    const t = totalesDelTurno([
      pedido({ total: 50, pagadoConBilletera: new Decimal(10) }),
      pedido({ total: 30, metodoPago: MetodoPago.TRANSFERENCIA }),
      pedido({ total: 80, pagadoConBilletera: new Decimal(20), estadoPago: EstadoPago.CREDITO }),
    ]);
    expect(t.efectivo.toNumber()).toBe(40);
    expect(t.transferencia.toNumber()).toBe(30);
    expect(t.billetera.toNumber()).toBe(30);
    expect(t.credito.toNumber()).toBe(60);
    expect(t.totalVendido.toNumber()).toBe(160);
  });

  it('el credito sin entregar en mostrador sigue pendiente, no a credito', () => {
    const t = totalesDelTurno([
      pedido({ estado: EstadoPedido.CONFIRMADO, estadoPago: EstadoPago.CREDITO }),
    ]);
    expect(t.porEntregar).toBe(1);
    expect(t.aCredito).toBe(0);
  });
});
