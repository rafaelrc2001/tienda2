import { Prisma } from '@prisma/client';

/**
 * Conciliacion (spec 05, 16): lo que dice cada registro contra lo que quedo en
 * el libro. Funciones puras.
 */

type Decimal = Prisma.Decimal;

export type Concepto = 'depositos' | 'operaciones' | 'liquidaciones' | 'cuentas';

/** Un registro ya comparado. */
export interface Comparado {
  concepto: Concepto;
  asociadoId: string;
  /** Con que se busca: la referencia, el folio o el nombre de lo que no cuadra. */
  referencia: string;
  /** Lo que tendria que haber por ese registro, con su signo. */
  esperado: Decimal;
  enLibro: Decimal;
  /** Null si cuadra. */
  problema: string | null;
}

export interface Renglon {
  concepto: Concepto;
  revisados: number;
  esperado: Decimal;
  enLibro: Decimal;
  diferencias: number;
}

const CONCEPTOS: Concepto[] = ['depositos', 'operaciones', 'liquidaciones', 'cuentas'];

/** Un renglon por concepto, tambien si no hubo nada que revisar. */
export function resumir(comparados: Comparado[]): Renglon[] {
  return CONCEPTOS.map((concepto) => {
    const suyos = comparados.filter((c) => c.concepto === concepto);
    const suma = (de: 'esperado' | 'enLibro'): Decimal =>
      suyos.reduce((s, c) => s.plus(c[de]), new Prisma.Decimal(0));
    return {
      concepto,
      revisados: suyos.length,
      esperado: suma('esperado'),
      enLibro: suma('enLibro'),
      diferencias: suyos.filter((c) => c.problema !== null).length,
    };
  });
}

/** Un deposito o un pago contra su movimiento: o estan los dos, o ninguno. */
export function problemaDeImporte(esperado: Decimal, enLibro: Decimal): string | null {
  if (esperado.equals(enLibro)) return null;
  if (enLibro.isZero()) return 'Falta en la cuenta corriente';
  if (esperado.isZero()) return 'Está en la cuenta corriente y no debería';
  return 'El importe no es el mismo';
}

/** Un asiento por su clave de idempotencia, con su signo. */
export type Asientos = Map<string, Decimal>;

/**
 * Movimiento por movimiento, no solo el neto: dos errores que se compensan
 * tambien son errores.
 */
export function problemaDeOperacion(esperados: Asientos, enLibro: Asientos): string | null {
  const faltan = [...esperados.keys()].filter((k) => !enLibro.has(k)).length;
  if (faltan > 0) return faltan === esperados.size ? 'Falta en la cuenta corriente' : 'Falta parte';
  if ([...enLibro.keys()].some((k) => !esperados.has(k))) {
    return esperados.size === 0
      ? 'Está en la cuenta corriente y no debería'
      : 'Tiene movimientos de más';
  }
  return [...esperados].some(([k, monto]) => !enLibro.get(k)?.equals(monto))
    ? 'El importe no es el mismo'
    : null;
}
