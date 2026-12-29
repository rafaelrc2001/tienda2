import { BaseCalculo, Prisma, TipoGanancia, UnidadCalculo } from '@prisma/client';
import {
  calcularGanancia,
  Condiciones,
  mismasCondiciones,
  motivoCondicionesInvalidas,
} from './ganancias';

const D = (n: number | string) => new Prisma.Decimal(n);
const operacion = { importe: D(100), precioVenta: D(80), costoBase: D(50), unidades: 1 };

const condiciones = (cambios: Partial<Condiciones> = {}): Condiciones => ({
  tipoGanancia: TipoGanancia.PORCENTAJE,
  valorGanancia: D(3),
  baseCalculo: BaseCalculo.IMPORTE_OPERACION,
  unidadCalculo: UnidadCalculo.OPERACION,
  modeloFinanciero: 'PREPAGO_BONIFICACION',
  tipoComisionPlataforma: null,
  valorComisionPlataforma: null,
  ...cambios,
});
const monto = (valor: number) =>
  condiciones({ tipoGanancia: TipoGanancia.MONTO, valorGanancia: D(valor), baseCalculo: null });

describe('calcularGanancia (spec 05, 4.2)', () => {
  it('recarga de $100 al 3 % deja $3', () => {
    expect(calcularGanancia(condiciones(), operacion).toNumber()).toBe(3);
  });

  it('tres mandaditos de $15 dejan $45', () => {
    expect(calcularGanancia(monto(15), { ...operacion, unidades: 3 }).toNumber()).toBe(45);
  });

  it('el porcentaje sobre precio o costo cuenta las unidades', () => {
    const dos = { ...operacion, unidades: 2 };
    const sobre = (baseCalculo: BaseCalculo) =>
      calcularGanancia(condiciones({ valorGanancia: D(10), baseCalculo }), dos).toNumber();
    expect(sobre(BaseCalculo.PRECIO_VENTA)).toBe(16);
    expect(sobre(BaseCalculo.COSTO_BASE)).toBe(10);
    // El importe de la operacion ya es el total: no se vuelve a multiplicar.
    expect(sobre(BaseCalculo.IMPORTE_OPERACION)).toBe(10);
  });

  it('redondea a centavos sin arrastrar punto flotante', () => {
    const ganancia = calcularGanancia(condiciones({ valorGanancia: D('1.5') }), {
      ...operacion,
      importe: D('67'),
    });
    expect(ganancia.toString()).toBe('1.01');
  });
});

describe('motivoCondicionesInvalidas', () => {
  it('acepta las dos modalidades', () => {
    expect(motivoCondicionesInvalidas(condiciones())).toBeNull();
    expect(motivoCondicionesInvalidas(monto(500))).toBeNull();
  });

  it('un porcentaje exige base y no pasa de 100', () => {
    expect(motivoCondicionesInvalidas(condiciones({ baseCalculo: null }))).toMatch(/importe/);
    expect(motivoCondicionesInvalidas(condiciones({ valorGanancia: D(101) }))).toMatch(/100/);
  });

  it('la comision de la plataforma va completa', () => {
    expect(
      motivoCondicionesInvalidas(condiciones({ tipoComisionPlataforma: TipoGanancia.MONTO })),
    ).toMatch(/tipo y su valor/);
  });
});

describe('mismasCondiciones', () => {
  it('3 y 3.00 son lo mismo; 3 y 4 no', () => {
    expect(mismasCondiciones(condiciones(), condiciones({ valorGanancia: D('3.00') }))).toBe(true);
    expect(mismasCondiciones(condiciones(), condiciones({ valorGanancia: D(4) }))).toBe(false);
  });

  it('cambiar la comision de la plataforma es otra version', () => {
    const con = condiciones({
      tipoComisionPlataforma: TipoGanancia.MONTO,
      valorComisionPlataforma: D(5),
    });
    expect(mismasCondiciones(condiciones(), con)).toBe(false);
  });
});
