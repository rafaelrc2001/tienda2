import {
  EstadoCuentaAsociado,
  EtiquetaMovimiento,
  Prisma,
  TipoMovimientoBilletera,
} from '@prisma/client';
import { diaEn, inicioDelDia, zonaDelNegocio } from '../ingresos/rango-de-fechas';

/** Reglas de la cuenta corriente (spec 05, 8 a 12). Funciones puras. */

type Decimal = Prisma.Decimal;
const CERO = new Prisma.Decimal(0);

/** Lo que un movimiento le hace al saldo: abono suma, cargo resta. */
export function efecto(tipo: TipoMovimientoBilletera, monto: Decimal): Decimal {
  return tipo === TipoMovimientoBilletera.ABONO ? monto : monto.negated();
}

/** Ganancia es remuneracion o bonificacion; un deposito nunca lo es (8.3 y 11.3). */
export function esGanancia(etiqueta: EtiquetaMovimiento): boolean {
  return etiqueta === EtiquetaMovimiento.GANANCIA || etiqueta === EtiquetaMovimiento.BONIFICACION;
}

/**
 * Que porcentaje del limite usa, en enteros hacia abajo: 89.9 todavia no es 90.
 * Sin limite autorizado, cualquier deuda ya lo rebasa.
 */
export function usoDelLimite(saldo: Decimal, limite: Decimal): number {
  if (!saldo.isNegative() || saldo.isZero()) return 0;
  if (limite.isZero()) return 100;
  return saldo.abs().times(100).dividedBy(limite).floor().toNumber();
}

/** Lo que la cuenta tiene, puede deber y ya comprometio. */
export interface Capacidad {
  saldoActual: Decimal;
  limiteDeuda: Decimal;
  reservado: Decimal;
  /** Pagos que ya solicito y siguen sin hacerse. */
  porLiquidar: Decimal;
}

/** El saldo si terminara hoy todo lo que ya acepto y se le pagara lo que pidio (12.1). */
export const saldoComprometido = (c: Capacidad): Decimal =>
  c.saldoActual.minus(c.reservado).minus(c.porLiquidar);

/** Cuanto mas se le puede cargar sin pasar de su limite; negativo si ya lo paso. */
export const creditoDisponible = (c: Capacidad): Decimal =>
  saldoComprometido(c).plus(c.limiteDeuda);

/**
 * Con cuanto puede pedir una recarga o pagar un recibo. Lo que exige fondeo sale
 * solo de su saldo, pero tampoco puede gastarse lo que ya comprometio.
 */
export function disponibleParaOperar(c: Capacidad, soloSaldo: boolean): Decimal {
  const credito = creditoDisponible(c);
  const propio = c.saldoActual.minus(c.porLiquidar);
  return Prisma.Decimal.max(soloSaldo ? Prisma.Decimal.min(propio, credito) : credito, 0);
}

/**
 * Lo que puede pedir que le paguen (13). Un saldo positivo no es todo suyo para
 * retirar: los depositos son para operar, y lo comprometido ya tiene destino.
 */
export const retirable = (c: Capacidad, fondeoSinUsar: Decimal): Decimal =>
  Prisma.Decimal.max(saldoComprometido(c).minus(fondeoSinUsar), 0);

export function estadoDeCuenta(saldo: Decimal, limite: Decimal): EstadoCuentaAsociado {
  const uso = usoDelLimite(saldo, limite);
  if (uso >= 100) return EstadoCuentaAsociado.BLOQUEO;
  if (uso >= 90) return EstadoCuentaAsociado.RIESGO_ALTO;
  if (uso >= 70) return EstadoCuentaAsociado.ADVERTENCIA;
  return EstadoCuentaAsociado.NORMAL;
}

// ------------------------------------------------------------------
// Periodo
// ------------------------------------------------------------------

export enum PeriodoCuenta {
  MES = 'mes',
  MES_PASADO = 'mes-pasado',
  SEMANA = '7-dias',
  TODO = 'todo',
}

/** Los limites del periodo en la zona del negocio. `fin` no se incluye. */
export function limitesDelPeriodo(
  periodo: PeriodoCuenta,
  ahora = new Date(),
  zona = zonaDelNegocio(),
): { inicio?: Date; fin?: Date } {
  const [anio, mes, dia] = diaEn(ahora, zona).split('-').map(Number);
  // `Date.UTC` acomoda solo el mes 0 y los dias negativos.
  const desde = (m: number, d: number): Date =>
    inicioDelDia(new Date(Date.UTC(anio, m - 1, d)).toISOString().slice(0, 10), zona);
  switch (periodo) {
    case PeriodoCuenta.MES:
      return { inicio: desde(mes, 1) };
    case PeriodoCuenta.MES_PASADO:
      return { inicio: desde(mes - 1, 1), fin: desde(mes, 1) };
    case PeriodoCuenta.SEMANA:
      return { inicio: desde(mes, dia - 6) };
    case PeriodoCuenta.TODO:
      return {};
  }
}

// ------------------------------------------------------------------
// Desglose
// ------------------------------------------------------------------

/**
 * Suma de movimientos iguales. Una reversion llega ya restada del grupo de su
 * original: un cargo revertido no es un cargo mas un abono, es un cargo menos.
 */
export interface GrupoMovimientos {
  categoria: string | null;
  tipo: TipoMovimientoBilletera;
  etiqueta: EtiquetaMovimiento;
  monto: Decimal;
}

export interface Totales {
  cargos: Decimal;
  abonos: Decimal;
  ganancias: Decimal;
  comisiones: Decimal;
}

export function totalizar(grupos: GrupoMovimientos[]): Totales {
  const suma = (cuales: (g: GrupoMovimientos) => boolean): Decimal =>
    grupos.filter(cuales).reduce((total, g) => total.plus(g.monto), CERO);
  return {
    cargos: suma((g) => g.tipo === TipoMovimientoBilletera.CARGO),
    abonos: suma((g) => g.tipo === TipoMovimientoBilletera.ABONO),
    ganancias: suma((g) => esGanancia(g.etiqueta)),
    comisiones: suma((g) => g.etiqueta === EtiquetaMovimiento.COMISION),
  };
}

export interface Desglose {
  depositado: Decimal;
  bonificaciones: Decimal;
  ganancias: Decimal;
  otrosAbonos: Decimal;
  cargos: Decimal;
  liquidaciones: Decimal;
}

/**
 * De donde sale el dinero (11.3). Las cuatro entradas menos cargos y
 * liquidaciones dan exactamente lo que se movio el saldo en el periodo.
 */
export function desglosar(grupos: GrupoMovimientos[]): Desglose {
  const { cargos, abonos } = totalizar(grupos);
  const de = (etiqueta: EtiquetaMovimiento, tipo: TipoMovimientoBilletera): Decimal =>
    grupos
      .filter((g) => g.etiqueta === etiqueta && g.tipo === tipo)
      .reduce((total, g) => total.plus(g.monto), CERO);
  const { ABONO, CARGO } = TipoMovimientoBilletera;
  const depositado = de(EtiquetaMovimiento.FONDEO, ABONO);
  const bonificaciones = de(EtiquetaMovimiento.BONIFICACION, ABONO);
  const ganancias = de(EtiquetaMovimiento.GANANCIA, ABONO);
  const liquidaciones = de(EtiquetaMovimiento.LIQUIDACION, CARGO);
  return {
    depositado,
    bonificaciones,
    ganancias,
    otrosAbonos: abonos.minus(depositado).minus(bonificaciones).minus(ganancias),
    cargos: cargos.minus(liquidaciones),
    liquidaciones,
  };
}
