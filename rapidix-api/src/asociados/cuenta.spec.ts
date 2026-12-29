import { EtiquetaMovimiento, Prisma, TipoMovimientoBilletera } from '@prisma/client';
import {
  creditoDisponible,
  disponibleParaOperar,
  desglosar,
  efecto,
  estadoDeCuenta,
  GrupoMovimientos,
  limitesDelPeriodo,
  PeriodoCuenta,
  totalizar,
  usoDelLimite,
} from './cuenta';

const d = (n: number | string) => new Prisma.Decimal(n);
const { ABONO, CARGO } = TipoMovimientoBilletera;

describe('saldo y limite', () => {
  it('abono suma y cargo resta', () => {
    expect(efecto(ABONO, d('25.10')).toString()).toBe('25.1');
    expect(efecto(CARGO, d('25.10')).toString()).toBe('-25.1');
  });

  it.each([
    [450, 1000, 0, 'NORMAL'],
    [0, 0, 0, 'NORMAL'],
    [-699.99, 1000, 69, 'NORMAL'],
    [-700, 1000, 70, 'ADVERTENCIA'],
    [-899.99, 1000, 89, 'ADVERTENCIA'],
    [-900, 1000, 90, 'RIESGO_ALTO'],
    [-999.99, 1000, 99, 'RIESGO_ALTO'],
    [-1000, 1000, 100, 'BLOQUEO'],
    [-1500, 1000, 150, 'BLOQUEO'],
    [-0.01, 0, 100, 'BLOQUEO'],
  ])('saldo %p con limite %p usa %p%% y queda %p', (saldo, limite, uso, estado) => {
    expect(usoDelLimite(d(saldo), d(limite))).toBe(uso);
    expect(estadoDeCuenta(d(saldo), d(limite))).toBe(estado);
  });
});

describe('limitesDelPeriodo', () => {
  const zona = 'America/Mexico_City';
  // 1 de enero en UTC, todavia 31 de diciembre en Mexico.
  const ahora = new Date('2027-01-01T03:00:00Z');
  const iso = (p: PeriodoCuenta) => {
    const { inicio, fin } = limitesDelPeriodo(p, ahora, zona);
    return [inicio?.toISOString(), fin?.toISOString()];
  };

  it('corta en la medianoche del negocio, no en la del servidor', () => {
    expect(iso(PeriodoCuenta.MES)).toEqual(['2026-12-01T06:00:00.000Z', undefined]);
    expect(iso(PeriodoCuenta.MES_PASADO)).toEqual([
      '2026-11-01T06:00:00.000Z',
      '2026-12-01T06:00:00.000Z',
    ]);
    expect(iso(PeriodoCuenta.SEMANA)).toEqual(['2026-12-25T06:00:00.000Z', undefined]);
    expect(iso(PeriodoCuenta.TODO)).toEqual([undefined, undefined]);
  });

  it('el mes pasado de enero es diciembre', () => {
    const { inicio } = limitesDelPeriodo(
      PeriodoCuenta.MES_PASADO,
      new Date('2027-01-15T18:00:00Z'),
      zona,
    );
    expect(inicio?.toISOString()).toBe('2026-12-01T06:00:00.000Z');
  });
});

describe('desglose', () => {
  const g = (
    etiqueta: EtiquetaMovimiento,
    tipo: TipoMovimientoBilletera,
    monto: number,
  ): GrupoMovimientos => ({ categoria: null, etiqueta, tipo, monto: d(monto) });
  // Deposito de 1,000 con 3% (9.2), una comision de tienda (9.1), una
  // remuneracion (9.4), un ajuste y una liquidacion.
  const grupos = [
    g('FONDEO', ABONO, 1000),
    g('BONIFICACION', ABONO, 30),
    g('GANANCIA', ABONO, 80),
    g('AJUSTE', ABONO, 5),
    g('COMISION', CARGO, 25),
    g('LIQUIDACION', CARGO, 60),
  ];

  it('un deposito no es ganancia; la bonificacion si', () => {
    const t = totalizar(grupos);
    expect(t.ganancias.toNumber()).toBe(110);
    expect(t.comisiones.toNumber()).toBe(25);
    expect([t.abonos.toNumber(), t.cargos.toNumber()]).toEqual([1115, 85]);
  });

  it('las partes suman lo que se movio el saldo', () => {
    const x = desglosar(grupos);
    expect(x.otrosAbonos.toNumber()).toBe(5);
    expect(x.cargos.toNumber()).toBe(25);
    expect(x.liquidaciones.toNumber()).toBe(60);
    const neto = x.depositado
      .plus(x.bonificaciones)
      .plus(x.ganancias)
      .plus(x.otrosAbonos)
      .minus(x.cargos)
      .minus(x.liquidaciones);
    expect(neto.toNumber()).toBe(1115 - 85);
  });
});

describe('capacidad (12)', () => {
  const c = (saldo: number, limite: number, reservado: number, porLiquidar = 0) => ({
    saldoActual: new Prisma.Decimal(saldo),
    limiteDeuda: new Prisma.Decimal(limite),
    reservado: new Prisma.Decimal(reservado),
    porLiquidar: new Prisma.Decimal(porLiquidar),
  });

  it('lo comprometido ya no se puede volver a usar', () => {
    expect(creditoDisponible(c(-200, 1000, 300)).toNumber()).toBe(500);
    expect(creditoDisponible(c(-900, 1000, 300)).toNumber()).toBe(-200);
  });

  it('el prepago sale de su saldo, sin tocar lo comprometido', () => {
    expect(disponibleParaOperar(c(500, 1000, 0), true).toNumber()).toBe(500);
    expect(disponibleParaOperar(c(500, 0, 200), true).toNumber()).toBe(300);
    expect(disponibleParaOperar(c(500, 1000, 200), false).toNumber()).toBe(1300);
    expect(disponibleParaOperar(c(-50, 0, 0), false).toNumber()).toBe(0);
    // Lo que ya pidio que le paguen no se gasta, aunque tenga limite.
    expect(disponibleParaOperar(c(500, 1000, 0, 450), true).toNumber()).toBe(50);
  });
});
