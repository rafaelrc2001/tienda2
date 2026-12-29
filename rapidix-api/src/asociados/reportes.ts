import { BadRequestException } from '@nestjs/common';
import {
  EstadoCuentaAsociado,
  EtiquetaMovimiento,
  Prisma,
  TipoMovimientoBilletera,
} from '@prisma/client';
import {
  diaEn,
  diaSiguiente,
  RangoDeFechas,
  rangoDeFechas,
  zonaDelNegocio,
} from '../ingresos/rango-de-fechas';
import { Capacidad, desglosar, GrupoMovimientos, saldoComprometido, totalizar } from './cuenta';

/**
 * Reportes del Centro de Asociados (spec 05, 14.4). Funciones puras.
 *
 * Todos salen con la misma forma, una tabla con sus columnas: la pantalla y el
 * Excel la pintan igual y ninguno de los dos vuelve a sumar.
 */

type Decimal = Prisma.Decimal;
const CERO = new Prisma.Decimal(0);

export enum Reporte {
  DINERO = 'dinero',
  PEDIDOS = 'pedidos',
  INVENTARIO = 'inventario',
  DEUDA = 'deuda',
}

export enum Agrupar {
  ASOCIADO = 'asociado',
  CATEGORIA = 'categoria',
  PRODUCTO = 'producto',
  PERIODO = 'periodo',
  TIPO = 'tipo',
}

/** Como se puede ver cada reporte; el primero es el que sale si no se dice. */
export const AGRUPACIONES: Record<Reporte, Agrupar[]> = {
  [Reporte.DINERO]: [
    Agrupar.ASOCIADO,
    Agrupar.CATEGORIA,
    Agrupar.PRODUCTO,
    Agrupar.PERIODO,
    Agrupar.TIPO,
  ],
  [Reporte.PEDIDOS]: [Agrupar.ASOCIADO, Agrupar.CATEGORIA, Agrupar.PRODUCTO, Agrupar.PERIODO],
  [Reporte.INVENTARIO]: [Agrupar.PRODUCTO, Agrupar.ASOCIADO, Agrupar.CATEGORIA],
  [Reporte.DEUDA]: [Agrupar.ASOCIADO],
};

export type Celda = string | number | null;

export interface Tabla {
  columnas: { titulo: string; formato: 'texto' | 'dinero' | 'numero' | 'porcentaje' }[];
  filas: Celda[][];
  /** Null si no hay filas: no hay nada que sumar. */
  total: Celda[] | null;
}

export const TITULO_DE: Record<Agrupar, string> = {
  [Agrupar.ASOCIADO]: 'Asociado',
  [Agrupar.CATEGORIA]: 'Categoría',
  [Agrupar.PRODUCTO]: 'Producto',
  [Agrupar.PERIODO]: 'Fecha',
  [Agrupar.TIPO]: 'Tipo de movimiento',
};

/** Lo que no tiene asociado, categoria o producto tambien cuenta: se dice. */
const SIN: Partial<Record<Agrupar, string>> = {
  [Agrupar.ASOCIADO]: 'Sin asociado',
  [Agrupar.CATEGORIA]: 'Sin categoría',
  [Agrupar.PRODUCTO]: 'Sin producto',
};

const ETIQUETAS: Record<EtiquetaMovimiento, string> = {
  GANANCIA: 'Ganancia',
  FONDEO: 'Depósito',
  BONIFICACION: 'Bonificación',
  COMISION: 'Comisión',
  PAGO_PRODUCTO: 'Pago de producto',
  COBRO_CLIENTE: 'Cobro al cliente por cuenta de la plataforma',
  COSTO_SERVICIO: 'Costo de servicio',
  AJUSTE: 'Ajuste',
  LIQUIDACION: 'Liquidación',
  REVERSION: 'Corrección',
};

const NIVELES: Record<EstadoCuentaAsociado, string> = {
  NORMAL: 'Normal',
  ADVERTENCIA: 'Advertencia',
  RIESGO_ALTO: 'Riesgo alto',
  BLOQUEO: 'Límite alcanzado',
};

// ------------------------------------------------------------------
// Periodo
// ------------------------------------------------------------------

const DIAS_MAXIMOS = 366;
const DIAS_POR_DIA = 31;

const diasEntre = (r: RangoDeFechas): number =>
  Math.round((Date.parse(diaSiguiente(r.hasta)) - Date.parse(r.desde)) / 86_400_000);

/** Sin fechas, lo que va del mes. Hasta un ano: mas no cabe en una pantalla. */
export function rangoDelReporte(
  desde?: string,
  hasta?: string,
  ahora = new Date(),
  zona = zonaDelNegocio(),
): RangoDeFechas {
  const hoy = diaEn(ahora, zona);
  const rango =
    desde || hasta
      ? rangoDeFechas(desde, hasta, ahora, zona)
      : rangoDeFechas(`${hoy.slice(0, 8)}01`, hoy, ahora, zona);
  if (diasEntre(rango) > DIAS_MAXIMOS) {
    throw new BadRequestException('Elige un periodo de hasta un año.');
  }
  return rango;
}

/** Hasta un mes va por dia; mas largo, por mes. */
export const vaPorMes = (r: RangoDeFechas): boolean => diasEntre(r) > DIAS_POR_DIA;

/** `2026-12-29` → `29/12/2026`; `2026-12` → `12/2026`. */
export const fechaLegible = (dia: string): string => dia.split('-').reverse().join('/');

// ------------------------------------------------------------------
// Tablas
// ------------------------------------------------------------------

export interface GrupoDeReporte extends Omit<GrupoMovimientos, 'categoria'> {
  clave: string | null;
  nombre: string | null;
  cuantos: number;
}

const texto = (titulo: string) => ({ titulo, formato: 'texto' as const });
const dinero = (titulo: string) => ({ titulo, formato: 'dinero' as const });
const numero = (titulo: string) => ({ titulo, formato: 'numero' as const });

const nombreDe = (agrupar: Agrupar, g: { clave: string | null; nombre: string | null }): string => {
  if (agrupar === Agrupar.PERIODO) return fechaLegible(g.clave ?? '');
  return g.nombre ?? SIN[agrupar] ?? '';
};

/** Las filas por fecha van en orden de fecha; las demas, por nombre. */
function ordenar<T extends { clave: string | null; nombre: string | null }>(
  agrupar: Agrupar,
  filas: T[],
): T[] {
  const por = (f: T): string =>
    agrupar === Agrupar.PERIODO ? (f.clave ?? '') : nombreDe(agrupar, f);
  return [...filas].sort((a, b) => por(a).localeCompare(por(b), 'es'));
}

/**
 * Lo que entro y salio de las cuentas. Usa el mismo desglose que ve el
 * asociado (11.3): un deposito nunca se suma a las ganancias.
 */
export function tablaDeDinero(agrupar: Agrupar, grupos: GrupoDeReporte[]): Tabla {
  const cuantos = (gs: GrupoDeReporte[]): number => gs.reduce((s, g) => s + g.cuantos, 0);
  const comoLibro = (gs: GrupoDeReporte[]): GrupoMovimientos[] =>
    gs.map((g) => ({ ...g, categoria: null }));

  if (agrupar === Agrupar.TIPO) {
    const celdas = (gs: GrupoDeReporte[]): Celda[] => {
      const t = totalizar(comoLibro(gs));
      return [cuantos(gs), t.abonos.toNumber(), t.cargos.toNumber()];
    };
    const etiquetas = Object.values(EtiquetaMovimiento).filter((e) =>
      grupos.some((g) => g.etiqueta === e),
    );
    return {
      columnas: [
        texto(TITULO_DE[agrupar]),
        numero('Movimientos'),
        dinero('Abonos'),
        dinero('Cargos'),
      ],
      filas: etiquetas.map((e) => [
        ETIQUETAS[e],
        ...celdas(grupos.filter((g) => g.etiqueta === e)),
      ]),
      total: grupos.length > 0 ? ['Total', ...celdas(grupos)] : null,
    };
  }

  const celdas = (gs: GrupoDeReporte[]): Celda[] => {
    const d = desglosar(comoLibro(gs));
    const { abonos } = totalizar(comoLibro(gs));
    return [
      cuantos(gs),
      d.ganancias.plus(d.bonificaciones).toNumber(),
      d.depositado.toNumber(),
      d.otrosAbonos.toNumber(),
      abonos.toNumber(),
      d.cargos.toNumber(),
      d.liquidaciones.toNumber(),
      abonos.minus(d.cargos).minus(d.liquidaciones).toNumber(),
    ];
  };
  const porClave = new Map<string | null, GrupoDeReporte[]>();
  for (const g of grupos) porClave.set(g.clave, [...(porClave.get(g.clave) ?? []), g]);
  return {
    columnas: [
      texto(TITULO_DE[agrupar]),
      numero('Movimientos'),
      dinero('Ganancias'),
      dinero('Depósitos'),
      dinero('Otros a favor'),
      dinero('Total de abonos'),
      dinero('Cargos'),
      dinero('Liquidaciones'),
      dinero('Cambio en el saldo'),
    ],
    filas: ordenar(
      agrupar,
      [...porClave.values()].map((gs) => ({ ...gs[0], gs })),
    ).map((f) => [nombreDe(agrupar, f), ...celdas(f.gs)]),
    total: grupos.length > 0 ? ['Total', ...celdas(grupos)] : null,
  };
}

export interface FilaDePedidos {
  clave: string | null;
  nombre: string | null;
  completados: number;
  cancelados: number;
  importe: Decimal;
}

/** El total viene aparte: un pedido con dos productos sale en dos filas y es uno. */
export function tablaDePedidos(
  agrupar: Agrupar,
  filas: FilaDePedidos[],
  total: Omit<FilaDePedidos, 'clave' | 'nombre'>,
): Tabla {
  const celdas = (f: Omit<FilaDePedidos, 'clave' | 'nombre'>): Celda[] => [
    f.completados,
    f.cancelados,
    f.importe.toNumber(),
  ];
  return {
    columnas: [
      texto(TITULO_DE[agrupar]),
      numero('Completados'),
      numero('Cancelados'),
      dinero('Importe de lo completado'),
    ],
    filas: ordenar(agrupar, filas).map((f) => [nombreDe(agrupar, f), ...celdas(f)]),
    total: filas.length > 0 ? ['Total', ...celdas(total)] : null,
  };
}

export interface Existencia {
  clave: string;
  nombre: string;
  total: number;
  reservado: number;
}

export function tablaDeInventario(agrupar: Agrupar, existencias: Existencia[]): Tabla {
  const porClave = new Map<string, Existencia>();
  for (const e of existencias) {
    const antes = porClave.get(e.clave);
    porClave.set(e.clave, {
      ...e,
      total: e.total + (antes?.total ?? 0),
      reservado: e.reservado + (antes?.reservado ?? 0),
    });
  }
  const celdas = (e: Pick<Existencia, 'total' | 'reservado'>): Celda[] => [
    e.total,
    e.reservado,
    e.total - e.reservado,
  ];
  const suma = (de: 'total' | 'reservado'): number => existencias.reduce((s, e) => s + e[de], 0);
  return {
    columnas: [
      texto(TITULO_DE[agrupar]),
      numero('Existencia'),
      numero('Apartado por pedidos'),
      numero('Disponible'),
    ],
    filas: ordenar(agrupar, [...porClave.values()]).map((e) => [e.nombre, ...celdas(e)]),
    total:
      existencias.length > 0
        ? ['Total', ...celdas({ total: suma('total'), reservado: suma('reservado') })]
        : null,
  };
}

export interface CuentaEnReporte extends Capacidad {
  nombre: string;
  uso: number;
  estadoCuenta: EstadoCuentaAsociado;
}

/** Lo que deberia si terminara hoy todo lo que acepto y se le pagara lo que pidio. */
export const exposicion = (c: Capacidad): Decimal =>
  Prisma.Decimal.max(saldoComprometido(c).negated(), 0);

/** Deuda y exposicion crediticia, primero quien mas usa su limite. */
export function tablaDeDeuda(cuentas: CuentaEnReporte[]): Tabla {
  const importes = (c: CuentaEnReporte): Decimal[] => [
    Prisma.Decimal.max(c.saldoActual.negated(), 0),
    Prisma.Decimal.max(c.saldoActual, 0),
    c.limiteDeuda,
    c.reservado,
    c.porLiquidar,
    exposicion(c),
  ];
  const suma = (i: number): number =>
    cuentas.reduce((s, c) => s.plus(importes(c)[i]), CERO).toNumber();
  return {
    columnas: [
      texto('Asociado'),
      dinero('Debe'),
      dinero('Se le debe'),
      dinero('Límite de deuda'),
      dinero('Apartado por pedidos'),
      dinero('Pagos solicitados'),
      dinero('Puede llegar a deber'),
      { titulo: 'Uso del límite', formato: 'porcentaje' },
      texto('Estado'),
    ],
    filas: [...cuentas]
      .sort((a, b) => b.uso - a.uso || a.nombre.localeCompare(b.nombre, 'es'))
      .map((c) => [
        c.nombre,
        ...importes(c).map((i) => i.toNumber()),
        c.uso,
        NIVELES[c.estadoCuenta],
      ]),
    total: cuentas.length > 0 ? ['Total', ...[0, 1, 2, 3, 4, 5].map(suma), null, null] : null,
  };
}

export interface MovimientoDeBanco {
  fecha: Date;
  tipo: TipoMovimientoBilletera;
  asociado: string;
  concepto: string;
  referencia: string | null;
  monto: Decimal;
}

/** Lo que debe salir igual en el estado de cuenta del banco. */
export function tablaDeBanco(movimientos: MovimientoDeBanco[], zona = zonaDelNegocio()): Tabla {
  const entra = (m: MovimientoDeBanco): boolean => m.tipo === TipoMovimientoBilletera.ABONO;
  const suma = (cuales: (m: MovimientoDeBanco) => boolean): number =>
    movimientos
      .filter(cuales)
      .reduce((s, m) => s.plus(m.monto), CERO)
      .toNumber();
  return {
    columnas: [
      texto('Fecha'),
      texto('Referencia'),
      texto('Asociado'),
      texto('Movimiento'),
      dinero('Entra'),
      dinero('Sale'),
    ],
    filas: movimientos.map((m) => [
      fechaLegible(diaEn(m.fecha, zona)),
      m.referencia,
      m.asociado,
      m.concepto,
      entra(m) ? m.monto.toNumber() : null,
      entra(m) ? null : m.monto.toNumber(),
    ]),
    total:
      movimientos.length > 0
        ? ['Total', null, null, null, suma(entra), suma((m) => !entra(m))]
        : null,
  };
}
