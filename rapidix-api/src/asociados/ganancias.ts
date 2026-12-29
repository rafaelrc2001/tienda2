import { BaseCalculo, Prisma, TipoGanancia, UnidadCalculo } from '@prisma/client';

const Decimal = Prisma.Decimal;
type Decimal = Prisma.Decimal;

/** Las condiciones comerciales de un producto, las que se versionan. */
export interface Condiciones {
  tipoGanancia: TipoGanancia;
  valorGanancia: Decimal;
  baseCalculo: BaseCalculo | null;
  unidadCalculo: UnidadCalculo;
  modeloFinanciero: string;
  tipoComisionPlataforma: TipoGanancia | null;
  valorComisionPlataforma: Decimal | null;
}

/** De donde sale la base de un porcentaje. `importe` es el de toda la operacion. */
export interface DatosOperacion {
  importe: Decimal;
  precioVenta: Decimal;
  costoBase: Decimal;
  unidades: number;
}

/**
 * El importe sobre el que se calcula el porcentaje. El de la operacion y el
 * depositado ya vienen totales; el precio y el costo son por unidad.
 */
export function importeBase(base: BaseCalculo, d: DatosOperacion): Decimal {
  switch (base) {
    case BaseCalculo.PRECIO_VENTA:
      return d.precioVenta.mul(d.unidades);
    case BaseCalculo.COSTO_BASE:
      return d.costoBase.mul(d.unidades);
    case BaseCalculo.IMPORTE_OPERACION:
    case BaseCalculo.IMPORTE_DEPOSITADO:
      return d.importe;
  }
}

/**
 * Las dos formulas de la spec 05, 4.2, a centavos:
 *
 * - PORCENTAJE: base x porcentaje / 100.
 * - MONTO: monto fijo x unidades reconocidas.
 */
export function calcularGanancia(
  c: Pick<Condiciones, 'tipoGanancia' | 'valorGanancia' | 'baseCalculo'>,
  d: DatosOperacion,
): Decimal {
  if (c.tipoGanancia === TipoGanancia.MONTO) {
    return c.valorGanancia.mul(d.unidades).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }
  if (!c.baseCalculo) throw new Error('Una ganancia por porcentaje necesita su base de cálculo');
  return importeBase(c.baseCalculo, d)
    .mul(c.valorGanancia)
    .div(100)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/**
 * Lo que cobra la plataforma, a centavos: porcentaje del importe o monto por
 * unidad reconocida. Cero si no se configuro.
 */
export function calcularComision(
  c: Pick<Condiciones, 'tipoComisionPlataforma' | 'valorComisionPlataforma'>,
  d: { importe: Decimal; unidades: number },
): Decimal {
  if (!c.tipoComisionPlataforma || !c.valorComisionPlataforma) return new Decimal(0);
  return (
    c.tipoComisionPlataforma === TipoGanancia.MONTO
      ? c.valorComisionPlataforma.mul(d.unidades)
      : d.importe.mul(c.valorComisionPlataforma).div(100)
  ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Por que no se pueden guardar estas condiciones; null si se puede. */
export function motivoCondicionesInvalidas(c: Condiciones): string | null {
  if (c.valorGanancia.isNegative()) return 'La ganancia no puede ser negativa.';
  if (c.tipoGanancia === TipoGanancia.PORCENTAJE) {
    if (!c.baseCalculo) return 'Elige sobre qué importe se calcula el porcentaje.';
    if (c.valorGanancia.gt(100)) return 'El porcentaje de ganancia no puede pasar de 100.';
  }
  if ((c.tipoComisionPlataforma === null) !== (c.valorComisionPlataforma === null)) {
    return 'La comisión de la plataforma necesita su tipo y su valor.';
  }
  if (c.valorComisionPlataforma?.isNegative()) {
    return 'La comisión de la plataforma no puede ser negativa.';
  }
  if (
    c.tipoComisionPlataforma === TipoGanancia.PORCENTAJE &&
    c.valorComisionPlataforma?.gt(100) === true
  ) {
    return 'La comisión de la plataforma no puede pasar de 100 %.';
  }
  return null;
}

/** Si dos condiciones son la misma: guardar sin cambios no crea una version. */
export function mismasCondiciones(a: Condiciones, b: Condiciones): boolean {
  const igual = (x: Decimal | null, y: Decimal | null): boolean =>
    x === null || y === null ? x === y : x.equals(y);
  return (
    a.tipoGanancia === b.tipoGanancia &&
    igual(a.valorGanancia, b.valorGanancia) &&
    a.baseCalculo === b.baseCalculo &&
    a.unidadCalculo === b.unidadCalculo &&
    a.modeloFinanciero === b.modeloFinanciero &&
    a.tipoComisionPlataforma === b.tipoComisionPlataforma &&
    igual(a.valorComisionPlataforma, b.valorComisionPlataforma)
  );
}
