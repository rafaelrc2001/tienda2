import { Prisma, TipoGanancia, UnidadCalculo } from '@prisma/client';
import {
  AsociadoEnMotor,
  faltaEnBodega,
  gananciaDeLinea,
  LineaEnBodega,
  motivoNoElegible,
  OrdenPorAsignar,
  porPreferencia,
  quienDebeSurtir,
  SIN_CREDITO,
} from './ordenes';

const linea = (otros: Partial<LineaEnBodega> = {}): LineaEnBodega => ({
  productoId: 'p',
  nombre: 'P',
  cantidad: 2,
  agotado: false,
  aptInventario: 5,
  asignable: true,
  ...otros,
});
const agotada = linea({ productoId: 'a', agotado: true, aptInventario: 0 });

describe('quienDebeSurtir', () => {
  it('primero la bodega: si alcanza, no se le ofrece a nadie', () => {
    expect(quienDebeSurtir([linea()], true)).toBe('BODEGA');
  });

  it('lo que bodega no tiene va a los asociados', () => {
    expect(quienDebeSurtir([agotada], false)).toBe('ASOCIADOS');
    expect(quienDebeSurtir([linea({ cantidad: 6 })], true)).toBe('ASOCIADOS');
  });

  it('va el pedido entero, si todo se puede asignar', () => {
    expect(quienDebeSurtir([agotada, linea()], true)).toBe('ASOCIADOS');
    expect(quienDebeSurtir([agotada, linea({ asignable: false })], true)).toBe('MIXTO');
  });

  it('sin permiso de asignacion todo sigue como antes', () => {
    expect(quienDebeSurtir([{ ...agotada, asignable: false }], true)).toBe('BODEGA');
  });

  it('lo que alguien apago a mano no se vende por otro lado', () => {
    const apagado = linea({ agotado: true });
    expect(faltaEnBodega(apagado, true)).toBe(false);
    expect(quienDebeSurtir([apagado], true)).toBe('BODEGA');
    expect(quienDebeSurtir([agotada, apagado], true)).toBe('BODEGA');
  });

  it('con el control de inventario apagado la cantidad no cuenta', () => {
    expect(quienDebeSurtir([linea({ cantidad: 6 })], false)).toBe('BODEGA');
  });
});

describe('motivoNoElegible', () => {
  const asociado: AsociadoEnMotor = {
    id: 'x',
    nombre: 'X',
    activo: true,
    disponible: true,
    maxOrdenes: 2,
    enCurso: 1,
    ubicacion: { lat: 18, lng: -93 },
    cobertura: { radio: { centro: { lat: 18, lng: -93 }, km: 5 }, colonias: [], poligonos: [] },
    categorias: new Set(['tienda']),
    productos: new Set(['p']),
    existencias: new Map([['p', 3]]),
    credito: new Prisma.Decimal(100),
  };
  const orden: OrdenPorAsignar = {
    lineas: [{ productoId: 'p', cantidad: 3, plataformaClave: 'tienda', requiereInventario: true }],
    destino: { punto: { lat: 18.01, lng: -93 } },
    exposicion: new Prisma.Decimal(0),
  };

  it('puede quien cumple todo', () => {
    expect(motivoNoElegible(asociado, orden)).toBeNull();
  });

  it.each<[string, Partial<AsociadoEnMotor>]>([
    ['No está activo', { activo: false }],
    ['No participa en la categoría', { categorias: new Set() }],
    ['No ofrece el producto', { productos: new Set() }],
    ['Fuera de su cobertura', { cobertura: null }],
    ['Sin existencia suficiente', { existencias: new Map([['p', 2]]) }],
    ['No está recibiendo pedidos', { disponible: false }],
    ['Llegó a su límite de pedidos', { enCurso: 2 }],
  ])('%s', (motivo, cambio) => {
    expect(motivoNoElegible({ ...asociado, ...cambio }, orden)).toBe(motivo);
  });

  it('se frena lo que pasaria su limite, y solo eso', () => {
    const con = (exposicion: number, credito: number) =>
      motivoNoElegible(
        { ...asociado, credito: new Prisma.Decimal(credito) },
        { ...orden, exposicion: new Prisma.Decimal(exposicion) },
      );
    expect(con(100, 100)).toBeNull();
    expect(con(100.01, 100)).toBe(SIN_CREDITO);
    // Ya paso su limite, pero esta orden no le resta nada.
    expect(con(0, -50)).toBeNull();
  });

  it('una entrega lejos, o sin ubicacion ni colonia, queda fuera de la zona', () => {
    const lejos = { ...orden, destino: { punto: { lat: 19, lng: -93 } } };
    expect(motivoNoElegible(asociado, lejos)).toBe('Fuera de su cobertura');
    expect(motivoNoElegible(asociado, { ...orden, destino: { punto: null } })).toBe(
      'Fuera de su cobertura',
    );
    expect(motivoNoElegible(asociado, { ...orden, destino: null })).toBeNull();
  });

  it('lo que no lleva inventario no mira existencias', () => {
    const servicio = { ...orden, lineas: [{ ...orden.lineas[0], requiereInventario: false }] };
    expect(motivoNoElegible({ ...asociado, existencias: new Map() }, servicio)).toBeNull();
  });
});

it('prefiere al mas cercano y desempata por carga', () => {
  const orden = [
    { id: 'sin', distanciaKm: null, enCurso: 0 },
    { id: 'lejos', distanciaKm: 4, enCurso: 0 },
    { id: 'ocupado', distanciaKm: 1, enCurso: 3 },
    { id: 'libre', distanciaKm: 1, enCurso: 0 },
  ].sort(porPreferencia);
  expect(orden.map((o) => o.id)).toEqual(['libre', 'ocupado', 'lejos', 'sin']);
});

describe('gananciaDeLinea', () => {
  const d = (n: number): Prisma.Decimal => new Prisma.Decimal(n);
  const venta = { cantidad: 3, precioUnitario: d(20), costoBase: d(12) };
  const monto = { tipoGanancia: TipoGanancia.MONTO, valorGanancia: d(15), baseCalculo: null };

  it('el monto por unidad se multiplica; por pedido se paga una vez', () => {
    const unidad = { ...monto, unidadCalculo: UnidadCalculo.UNIDAD_ENTREGADA };
    const pedido = { ...monto, unidadCalculo: UnidadCalculo.PEDIDO };
    expect(gananciaDeLinea(unidad, venta).toNumber()).toBe(45);
    expect(gananciaDeLinea(pedido, venta).toNumber()).toBe(15);
  });

  it.each([
    ['IMPORTE_OPERACION', 6],
    ['PRECIO_VENTA', 6],
    ['COSTO_BASE', 3.6],
  ] as const)('10%% sobre %s', (baseCalculo, esperado) => {
    const condiciones = {
      tipoGanancia: TipoGanancia.PORCENTAJE,
      valorGanancia: d(10),
      baseCalculo,
      unidadCalculo: UnidadCalculo.OPERACION,
    };
    expect(gananciaDeLinea(condiciones, venta).toNumber()).toBe(esperado);
  });
});
