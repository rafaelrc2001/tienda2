import { Prisma } from '@prisma/client';
import { problemaDeImporte, problemaDeOperacion, resumir } from './conciliacion';
import {
  Agrupar,
  CuentaEnReporte,
  GrupoDeReporte,
  rangoDelReporte,
  tablaDeBanco,
  tablaDeDeuda,
  tablaDeDinero,
  tablaDeInventario,
  tablaDePedidos,
  vaPorMes,
} from './reportes';

const d = (n: number) => new Prisma.Decimal(n);
const zona = 'America/Mexico_City';

const grupo = (
  clave: string | null,
  tipo: GrupoDeReporte['tipo'],
  etiqueta: GrupoDeReporte['etiqueta'],
  monto: number,
): GrupoDeReporte => ({ clave, nombre: clave, tipo, etiqueta, monto: d(monto), cuantos: 1 });

describe('rangoDelReporte', () => {
  // Las 20:00 del 31 de diciembre en Mexico: en UTC ya es enero.
  const ahora = new Date('2027-01-01T02:00:00Z');

  it('sin fechas es lo que va del mes del negocio', () => {
    const r = rangoDelReporte(undefined, undefined, ahora, zona);
    expect([r.desde, r.hasta]).toEqual(['2026-12-01', '2026-12-31']);
    expect(vaPorMes(r)).toBe(false);
  });

  it('mas de un mes va por mes, y mas de un ano no se acepta', () => {
    expect(vaPorMes(rangoDelReporte('2026-01-01', '2026-02-01', ahora, zona))).toBe(true);
    expect(() => rangoDelReporte('2024-01-01', '2024-12-31', ahora, zona)).not.toThrow();
    expect(() => rangoDelReporte('2025-01-01', '2026-12-31', ahora, zona)).toThrow('un año');
  });
});

describe('tablaDeDinero', () => {
  const grupos = [
    grupo('Beto', 'ABONO', 'FONDEO', 1000),
    grupo('Beto', 'ABONO', 'BONIFICACION', 30),
    grupo('Beto', 'CARGO', 'COSTO_SERVICIO', 400),
    grupo('Beto', 'CARGO', 'LIQUIDACION', 25),
    grupo('Ana', 'ABONO', 'GANANCIA', 15.1),
    grupo('Ana', 'ABONO', 'AJUSTE', 0.2),
  ];

  it('un deposito no es ganancia y los totales cuadran con el saldo', () => {
    const t = tablaDeDinero(Agrupar.ASOCIADO, grupos);
    expect(t.filas).toEqual([
      ['Ana', 2, 15.1, 0, 0.2, 15.3, 0, 0, 15.3],
      ['Beto', 4, 30, 1000, 0, 1030, 400, 25, 605],
    ]);
    expect(t.total).toEqual(['Total', 6, 45.1, 1000, 0.2, 1045.3, 400, 25, 620.3]);
    expect(t.columnas).toHaveLength(t.filas[0].length);
  });

  it('por tipo de movimiento, la liquidacion es un cargo', () => {
    const t = tablaDeDinero(Agrupar.TIPO, grupos);
    expect(t.filas).toContainEqual(['Liquidación', 1, 0, 25]);
    expect(t.total).toEqual(['Total', 6, 1045.3, 425]);
  });

  it('por fecha va en orden de calendario, no de texto', () => {
    const t = tablaDeDinero(Agrupar.PERIODO, [
      grupo('2027-01-02', 'ABONO', 'GANANCIA', 1),
      grupo('2026-12-31', 'ABONO', 'GANANCIA', 1),
    ]);
    expect(t.filas.map((f) => f[0])).toEqual(['31/12/2026', '02/01/2027']);
  });

  it('lo que no tiene categoria se dice, y sin nada no hay total', () => {
    expect(tablaDeDinero(Agrupar.CATEGORIA, [grupo(null, 'CARGO', 'AJUSTE', 5)]).filas[0][0]).toBe(
      'Sin categoría',
    );
    expect(tablaDeDinero(Agrupar.ASOCIADO, []).total).toBeNull();
  });
});

it('tablaDePedidos no suma dos veces un pedido con dos productos', () => {
  const fila = { completados: 1, cancelados: 0, importe: d(10) };
  const t = tablaDePedidos(
    Agrupar.PRODUCTO,
    [
      { clave: 'b', nombre: 'Pan', ...fila },
      { clave: 'a', nombre: 'Agua', ...fila },
    ],
    { completados: 1, cancelados: 0, importe: d(20) },
  );
  expect(t.filas.map((f) => f[0])).toEqual(['Agua', 'Pan']);
  expect(t.total).toEqual(['Total', 1, 0, 20]);
});

it('tablaDeInventario junta lo del mismo producto', () => {
  const t = tablaDeInventario(Agrupar.PRODUCTO, [
    { clave: 'p', nombre: 'Pan', total: 5, reservado: 2 },
    { clave: 'p', nombre: 'Pan', total: 3, reservado: 0 },
  ]);
  expect(t.filas).toEqual([['Pan', 8, 2, 6]]);
  expect(t.total).toEqual(['Total', 8, 2, 6]);
});

it('tablaDeDeuda: primero quien mas usa su limite, con lo que puede llegar a deber', () => {
  const cuenta = (nombre: string, saldo: number, reservado: number, uso: number) =>
    ({
      nombre,
      saldoActual: d(saldo),
      limiteDeuda: d(100),
      reservado: d(reservado),
      porLiquidar: d(0),
      uso,
      estadoCuenta: 'NORMAL',
    }) satisfies CuentaEnReporte;
  const t = tablaDeDeuda([cuenta('Ana', 50, 20, 0), cuenta('Beto', -30, 40, 70)]);
  expect(t.filas).toEqual([
    ['Beto', 30, 0, 100, 40, 0, 70, 70, 'Normal'],
    ['Ana', 0, 50, 100, 20, 0, 0, 0, 'Normal'],
  ]);
  expect(t.total).toEqual(['Total', 30, 50, 200, 60, 0, 70, null, null]);
});

it('tablaDeBanco separa lo que entra de lo que sale, en el dia del negocio', () => {
  const comun = { fecha: new Date('2027-01-01T02:00:00Z'), asociado: 'Ana', concepto: 'x' };
  const t = tablaDeBanco(
    [
      { ...comun, tipo: 'ABONO', referencia: 'A1', monto: d(100) },
      { ...comun, tipo: 'CARGO', referencia: 'B2', monto: d(40) },
    ],
    zona,
  );
  expect(t.filas[0]).toEqual(['31/12/2026', 'A1', 'Ana', 'x', 100, null]);
  expect(t.total).toEqual(['Total', null, null, null, 100, 40]);
});

describe('conciliacion', () => {
  it('problemaDeImporte', () => {
    expect(problemaDeImporte(d(5), d(5))).toBeNull();
    expect(problemaDeImporte(d(5), d(0))).toContain('Falta');
    expect(problemaDeImporte(d(0), d(5))).toContain('no debería');
    expect(problemaDeImporte(d(5), d(6))).toContain('importe');
  });

  it('problemaDeOperacion mira cada movimiento, no solo el neto', () => {
    const m = (x: Record<string, number>) =>
      new Map(Object.entries(x).map(([k, v]) => [k, d(v)] as const));
    expect(problemaDeOperacion(m({ a: 5, b: -2 }), m({ a: 5, b: -2 }))).toBeNull();
    // Mismo neto, distintos movimientos.
    expect(problemaDeOperacion(m({ a: 5, b: -2 }), m({ a: 6, b: -3 }))).toContain('importe');
    expect(problemaDeOperacion(m({ a: 5, b: -2 }), m({ a: 5 }))).toBe('Falta parte');
    expect(problemaDeOperacion(m({ a: 5 }), m({}))).toContain('Falta en');
    expect(problemaDeOperacion(m({ a: 5 }), m({ a: 5, c: 1 }))).toContain('de más');
    expect(problemaDeOperacion(m({}), m({ c: 1 }))).toContain('no debería');
    expect(problemaDeOperacion(m({}), m({}))).toBeNull();
  });

  it('resumir da un renglon por concepto aunque no haya nada', () => {
    const r = resumir([
      {
        concepto: 'depositos',
        asociadoId: 'a',
        referencia: 'X',
        esperado: d(5),
        enLibro: d(0),
        problema: 'Falta',
      },
    ]);
    expect(r.map((x) => [x.concepto, x.revisados, x.diferencias])).toEqual([
      ['depositos', 1, 1],
      ['operaciones', 0, 0],
      ['liquidaciones', 0, 0],
      ['cuentas', 0, 0],
    ]);
  });
});
