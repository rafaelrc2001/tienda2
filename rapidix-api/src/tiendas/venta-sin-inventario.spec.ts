import { EstadoPago, EstadoPedido, MetodoEntrega, MetodoPago, Prisma } from '@prisma/client';
import { PedidoDelTurno, salioDelMostrador, totalesDelTurno } from '../pdv/corte-de-caja';
import { FaltanteEnTienda } from './tiendas.service';
import {
  avisoDeFaltante,
  faltantesQueBloquean,
  libreParaEntregar,
  repartirEntrega,
} from './venta-sin-inventario';

function faltante(cambios: Partial<FaltanteEnTienda> = {}): FaltanteEnTienda {
  return {
    productoId: 'p1',
    nombre: 'Agua 1L',
    pedido: 10,
    disponible: 5,
    deshabilitado: false,
    ...cambios,
  };
}

describe('faltantesQueBloquean', () => {
  it('con la opcion apagada, vender sin existencia sigue bloqueado', () => {
    const faltantes = [faltante()];
    expect(
      faltantesQueBloquean(faltantes, { permitida: false, metodoEntrega: MetodoEntrega.TIENDA }),
    ).toEqual(faltantes);
  });

  it('con la opcion encendida, la falta de piezas ya no bloquea', () => {
    expect(
      faltantesQueBloquean([faltante(), faltante({ productoId: 'p2', disponible: 0 })], {
        permitida: true,
        metodoEntrega: MetodoEntrega.TIENDA,
      }),
    ).toEqual([]);
  });

  it('lo que la tienda deshabilito sigue bloqueado aunque venda sin inventario', () => {
    const deshabilitado = faltante({ productoId: 'p2', deshabilitado: true });
    expect(
      faltantesQueBloquean([faltante(), deshabilitado], {
        permitida: true,
        metodoEntrega: MetodoEntrega.TIENDA,
      }),
    ).toEqual([deshabilitado]);
  });

  it('a domicilio no se vende sin inventario', () => {
    const faltantes = [faltante()];
    expect(
      faltantesQueBloquean(faltantes, { permitida: true, metodoEntrega: MetodoEntrega.DOMICILIO }),
    ).toEqual(faltantes);
  });
});

describe('repartirEntrega', () => {
  it('pide 10 y hay 5: se lleva 5 y se le deben 5', () => {
    expect(repartirEntrega(10, 5)).toEqual({ entregadas: 5, pendientes: 5 });
  });

  it('con existencia de sobra no se debe nada', () => {
    expect(repartirEntrega(3, 8)).toEqual({ entregadas: 3, pendientes: 0 });
  });

  it('en cero o en negativo se debe todo', () => {
    expect(repartirEntrega(4, 0)).toEqual({ entregadas: 0, pendientes: 4 });
    expect(repartirEntrega(4, -6)).toEqual({ entregadas: 0, pendientes: 4 });
  });

  it('en un pedido mixto solo los faltantes quedan pendientes', () => {
    const lineas = [
      { productoId: 'con', pedidas: 2, hay: 10 },
      { productoId: 'sin', pedidas: 7, hay: 3 },
    ];
    const pendientes = lineas
      .map((l) => ({ productoId: l.productoId, ...repartirEntrega(l.pedidas, l.hay) }))
      .filter((l) => l.pendientes > 0);
    expect(pendientes).toEqual([{ productoId: 'sin', entregadas: 3, pendientes: 4 }]);
  });
});

describe('libreParaEntregar', () => {
  it('no le da a este pedido lo prometido a otros: se debe lo que se aviso al vender', () => {
    // Hay 100, otros pedidos sin entregar tienen 3 y este pide 102: le tocan 97.
    const libre = libreParaEntregar({ saldo: 100, deuda: 0, prometido: 105, propias: 102 });
    expect(libre).toBe(97);
    expect(repartirEntrega(102, libre)).toEqual({ entregadas: 97, pendientes: 5 });
  });

  it('lo que ya se debe a otros clientes sigue en el anaquel y es de ellos', () => {
    // Saldo -2 porque se deben 5: en el anaquel hay 3, prometidas a otro pedido de 3.
    expect(libreParaEntregar({ saldo: -2, deuda: 5, prometido: 3 + 4, propias: 4 })).toBe(0);
    // Sin otros pedidos esas 3 si le tocan.
    expect(libreParaEntregar({ saldo: -2, deuda: 5, prometido: 4, propias: 4 })).toBe(3);
  });

  it('entregar lo pendiente pide las piezas en el anaquel sin volver a descontarlas', () => {
    // Se deben 5 y el saldo esta en -5: no ha llegado nada, no se puede entregar.
    expect(libreParaEntregar({ saldo: -5, deuda: 5, prometido: 0, propias: 0 })).toBe(0);
    // Llego una transferencia de 10: el saldo pasa a 5 y en el anaquel hay 10.
    expect(libreParaEntregar({ saldo: 5, deuda: 5, prometido: 0, propias: 0 })).toBe(10);
  });
});

describe('avisoDeFaltante', () => {
  it('dice cuanto se queda debiendo', () => {
    expect(avisoDeFaltante(faltante())).toBe('Agua 1L: hay 5; se le quedan debiendo 5.');
    expect(avisoDeFaltante(faltante({ disponible: 0 }))).toBe(
      'Agua 1L: la tienda no tiene existencias; se le quedan debiendo 10.',
    );
  });
});

describe('corte de caja con lo que se debe', () => {
  const Decimal = Prisma.Decimal;
  const pendiente: PedidoDelTurno = {
    estado: EstadoPedido.PENDIENTE_ENTREGA,
    estadoPago: EstadoPago.PAGADO,
    metodoPago: MetodoPago.EFECTIVO,
    metodoEntrega: MetodoEntrega.TIENDA,
    total: new Decimal(100),
    pagadoConBilletera: new Decimal(0),
  };

  it('un pendiente de entrega ya salio del mostrador', () => {
    expect(salioDelMostrador(EstadoPedido.PENDIENTE_ENTREGA)).toBe(true);
    expect(salioDelMostrador(EstadoPedido.CONFIRMADO)).toBe(false);
  });

  it('cuenta su dinero en caja y no impide cerrar el turno', () => {
    const totales = totalesDelTurno([pendiente]);
    expect(totales.porEntregar).toBe(0);
    expect(totales.cobrados).toBe(1);
    expect(totales.efectivo.toNumber()).toBe(100);
  });
});
