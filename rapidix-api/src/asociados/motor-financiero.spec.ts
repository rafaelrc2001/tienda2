import { BaseCalculo, Prisma, TipoGanancia, UnidadCalculo } from '@prisma/client';
import { Condiciones } from './ganancias';
import {
  abonosDeOperacion,
  Asiento,
  asientosDeDeposito,
  asientosDeOrden,
  cargosDeOperacion,
  cuentasDeLinea,
  exposicionDe,
  LineaAceptada,
  motivoModeloInvalido,
} from './motor-financiero';

const D = (n: number | string) => new Prisma.Decimal(n);
const { MONTO, PORCENTAJE } = TipoGanancia;

const regla = (modeloFinanciero: string, cambios: Partial<Condiciones> = {}): Condiciones => ({
  tipoGanancia: MONTO,
  valorGanancia: D(0),
  baseCalculo: null,
  unidadCalculo: UnidadCalculo.OPERACION,
  modeloFinanciero,
  tipoComisionPlataforma: null,
  valorComisionPlataforma: null,
  ...cambios,
});
const comision = (tipo: TipoGanancia, valor: number) => ({
  tipoComisionPlataforma: tipo,
  valorComisionPlataforma: D(valor),
});

/** Una linea como queda al aceptarse. */
function linea(c: Condiciones, precio: number, cantidad = 1, id = 'l'): LineaAceptada {
  const precioUnitario = D(precio);
  const cuentas = cuentasDeLinea(c, { cantidad, precioUnitario, costoBase: D(0) });
  return {
    id,
    productoId: 'p',
    nombre: 'Producto',
    cantidad,
    precioUnitario,
    plataformaClave: 'x',
    reglaId: 'r',
    ganancia: cuentas.ganancia,
    comision: cuentas.comision,
    regla: c,
  };
}
const orden = (cobrado: number, ...lineas: LineaAceptada[]) =>
  asientosDeOrden({ folio: 'F1', plataformaClave: 'x', cobrado: D(cobrado), lineas });
const leer = (asientos: Asiento[]) =>
  asientos.map((a) => `${a.tipo} ${a.etiqueta} ${a.monto.toFixed(2)}`);

describe('12 exposicion: lo que terminar la orden le resta a la cuenta', () => {
  const de = (cobrado: number, ...l: LineaAceptada[]) => exposicionDe(D(cobrado), l).toNumber();
  const venta = regla('VENTA_PROPIA', comision(PORCENTAJE, 5));
  const platillo = regla('REMUNERACION_PRODUCTO', { valorGanancia: D(40) });

  it('Tienda en efectivo: la comision; si ya pago el cliente, nada', () => {
    expect(de(500, linea(venta, 500))).toBe(25);
    expect(de(0, linea(venta, 500))).toBe(0);
  });

  it('Alimentos y mandados: solo el efectivo que no es suyo', () => {
    expect(de(100, linea(platillo, 100))).toBe(60);
    expect(de(0, linea(platillo, 100))).toBe(0);
  });

  it('el envio que cobra con su venta tambien compromete', () => {
    expect(de(540, linea(venta, 500))).toBe(65);
  });
});

describe('9.1 Tienda: el asociado vende lo suyo', () => {
  const venta = regla('VENTA_PROPIA', comision(PORCENTAJE, 5));

  it('cobro $500 en efectivo: solo se le carga el 5 %', () => {
    expect(leer(orden(500, linea(venta, 500)))).toEqual(['CARGO COMISION 25.00']);
    expect(
      cuentasDeLinea(venta, { cantidad: 1, precioUnitario: D(500), costoBase: D(0) }).neto,
    ).toEqual(D(475));
  });

  it('cobro la plataforma: se le debe su venta', () => {
    expect(leer(orden(0, linea(venta, 500)))).toEqual([
      'ABONO PAGO_PRODUCTO 500.00',
      'CARGO COMISION 25.00',
    ]);
  });

  it('el envio que cobro es de la plataforma; el cupon que ella regalo, no lo paga el', () => {
    expect(leer(orden(530, linea(venta, 500)))[0]).toBe('CARGO COBRO_CLIENTE 30.00');
    expect(leer(orden(450, linea(venta, 500)))[0]).toBe('ABONO PAGO_PRODUCTO 50.00');
  });

  it('comision fija: una vez, o por unidad si asi se reconoce', () => {
    const fija = comision(MONTO, 2);
    expect(linea(regla('VENTA_PROPIA', fija), 100, 3).comision).toEqual(D(2));
    const porUnidad = { ...fija, unidadCalculo: UnidadCalculo.UNIDAD_ENTREGADA };
    expect(linea(regla('VENTA_PROPIA', porUnidad), 100, 3).comision).toEqual(D(6));
  });
});

describe('9.2 Recargas', () => {
  it('deposito de $1,000 con 3 %: dos abonos, y solo el segundo es bonificacion', () => {
    const deposito = (porcentaje: number | null) =>
      leer(
        asientosDeDeposito({
          importe: D(1000),
          plataformaClave: 'recargas',
          productoId: 'p',
          reglaId: 'r',
          porcentaje: porcentaje === null ? null : D(porcentaje),
        }),
      );
    expect(deposito(3)).toEqual(['ABONO FONDEO 1000.00', 'ABONO BONIFICACION 30.00']);
    expect(deposito(null)).toEqual(['ABONO FONDEO 1000.00']);
  });

  it('lo bonificado al depositar no se vuelve a pagar en cada recarga', () => {
    const alDepositar = regla('PREPAGO_BONIFICACION', {
      tipoGanancia: PORCENTAJE,
      valorGanancia: D(3),
      baseCalculo: BaseCalculo.IMPORTE_DEPOSITADO,
    });
    expect(abonosDeOperacion(linea(alDepositar, 100))).toEqual([]);
    const porRecarga = { ...alDepositar, baseCalculo: BaseCalculo.IMPORTE_OPERACION };
    expect(leer(abonosDeOperacion(linea(porRecarga, 100)))).toEqual(['ABONO GANANCIA 3.00']);
    expect(leer(cargosDeOperacion(linea(porRecarga, 100), D(100), '99'))).toEqual([
      'CARGO COSTO_SERVICIO 100.00',
    ]);
  });
});

it('9.3 Pago de servicios: recibo de $500 y $5 de comision, dos cargos', () => {
  const l = linea(regla('PAGO_SERVICIO', comision(MONTO, 5)), 500);
  expect(leer(cargosDeOperacion(l, D(500), '123'))).toEqual([
    'CARGO COSTO_SERVICIO 500.00',
    'CARGO COMISION 5.00',
  ]);
  // La comision es de la plataforma: no se asume que sea ganancia suya.
  expect(abonosDeOperacion(l)).toEqual([]);
});

describe('9.4 a 9.6: el producto es de la plataforma', () => {
  const porUnidad = regla('REMUNERACION_PRODUCTO', {
    valorGanancia: D(40),
    unidadCalculo: UnidadCalculo.UNIDAD_ENTREGADA,
  });

  it('dos paquetes a $40: abono de $80', () => {
    expect(leer(orden(0, linea(porUnidad, 90, 2)))).toEqual(['ABONO GANANCIA 80.00']);
  });

  it('si ademas cobro el efectivo, se le carga entero', () => {
    expect(leer(orden(210, linea(porUnidad, 90, 2)))).toEqual([
      'CARGO COBRO_CLIENTE 210.00',
      'ABONO GANANCIA 80.00',
    ]);
  });

  it('mandado de $15 por entrega y tramite vendido en $100', () => {
    const entrega = regla('REMUNERACION_ENTREGA', { valorGanancia: D(15) });
    expect(leer(orden(0, linea(entrega, 60)))).toEqual(['ABONO GANANCIA 15.00']);
    const tramite = regla('TRAMITE_VENTA', { valorGanancia: D(100) });
    expect(leer(orden(0, linea(tramite, 300)))).toEqual(['ABONO GANANCIA 100.00']);
  });

  it('mezclado con una venta suya, cada quien se queda con lo que es suyo', () => {
    const suya = linea(regla('VENTA_PROPIA', comision(PORCENTAJE, 10)), 100, 1, 'a');
    expect(leer(orden(280, suya, linea(porUnidad, 90, 2, 'b')))).toEqual([
      'CARGO COBRO_CLIENTE 180.00',
      'CARGO COMISION 10.00',
      'ABONO GANANCIA 80.00',
    ]);
  });
});

it('cada asiento lleva su propia clave dentro de la operacion', () => {
  const c = regla('REMUNERACION_PRODUCTO', { valorGanancia: D(5), ...comision(MONTO, 1) });
  const partes = orden(50, linea(c, 20, 1, 'a'), linea(c, 30, 1, 'b')).map((a) => a.parte);
  expect(new Set(partes).size).toBe(5);
});

describe('motivoModeloInvalido', () => {
  const tienda = { enTienda: true, permiteAsignacion: true };
  const servicio = { enTienda: false, permiteAsignacion: false };

  it.each([
    ['venta sin comision', regla('VENTA_PROPIA'), tienda, /comisión/],
    [
      'venta con ganancia',
      regla('VENTA_PROPIA', { valorGanancia: D(5), ...comision(MONTO, 1) }),
      tienda,
      /no se le paga ganancia/,
    ],
    ['recibo sin comision', regla('PAGO_SERVICIO'), servicio, /comisión/],
    ['recarga en la Tienda', regla('PREPAGO_BONIFICACION'), tienda, /solo para servicios/],
    [
      'recarga que se asigna',
      regla('PREPAGO_BONIFICACION'),
      { enTienda: false, permiteAsignacion: true },
      /no se asignan/,
    ],
  ])('%s', (_caso, c, producto, texto) => {
    expect(motivoModeloInvalido(c, producto)).toMatch(texto);
  });

  it('acepta lo demas, tambien un modelo nuevo', () => {
    expect(motivoModeloInvalido(regla('VENTA_PROPIA', comision(MONTO, 0)), tienda)).toBeNull();
    expect(motivoModeloInvalido(regla('REMUNERACION_PRODUCTO'), tienda)).toBeNull();
    expect(motivoModeloInvalido(regla('OTRO'), tienda)).toBeNull();
  });
});
