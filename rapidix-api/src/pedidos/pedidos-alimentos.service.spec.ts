import { ConflictException, BadRequestException } from '@nestjs/common';
import { EstadoAlimentos, ModoAlimentos, Prisma } from '@prisma/client';
import {
  PedidosAlimentosService,
  aEntregaDto,
  direccionDeAlimentos,
  instruccionesDelDia,
  ordenEntregas,
  siguientePaso,
  motivoDiasInvalidos,
  textoOpcional,
} from './pedidos-alimentos.service';
import { CrearPedidoAlimentosDto } from './dto/carrito.dto';

const D = (n: number) => new Prisma.Decimal(n);

describe('motivoDiasInvalidos', () => {
  it('un pedido unico es de un solo dia', () => {
    expect(motivoDiasInvalidos(ModoAlimentos.UNICO, [{ fecha: '2026-12-18' }])).toBeNull();
    expect(
      motivoDiasInvalidos(ModoAlimentos.UNICO, [{ fecha: '2026-12-18' }, { fecha: '2026-12-19' }]),
    ).toMatch(/solo día/);
  });

  it('no deja repetir un dia', () => {
    expect(
      motivoDiasInvalidos(ModoAlimentos.SEMANA, [{ fecha: '2026-12-18' }, { fecha: '2026-12-18' }]),
    ).toMatch(/repetido/);
    expect(
      motivoDiasInvalidos(ModoAlimentos.SEMANA, [{ fecha: '2026-12-18' }, { fecha: '2026-12-19' }]),
    ).toBeNull();
  });
});

describe('textoOpcional', () => {
  it('quita espacios de sobra y deja null si no hay texto', () => {
    expect(textoOpcional('  sin   cebolla \n salsa aparte ')).toBe('sin cebolla salsa aparte');
    expect(textoOpcional('   ')).toBeNull();
    expect(textoOpcional(undefined)).toBeNull();
  });
});

describe('PedidosAlimentosService.crear', () => {
  const linea = (
    productoId: string,
    cantidad: number,
    importe: number,
    categoria = 'Alimentos Preparados',
  ) => ({
    productoId,
    nombre: `Platillo ${productoId}`,
    categoria,
    cantidad,
    importe: D(importe),
  });

  /** Lo liberado para venta de cada platillo; 99 a los que no se mencionan. */
  function armar(
    lineasPorDia: ReturnType<typeof linea>[][],
    existencias: Record<string, number> = {},
  ) {
    let llamada = 0;
    const subtotal = (lineas: ReturnType<typeof linea>[]) =>
      lineas.reduce((s, l) => s.add(l.importe), D(0));
    const carrito = {
      resolver: jest.fn(async () => {
        const lineas = lineasPorDia[llamada++];
        return { lineas, subtotal: subtotal(lineas) };
      }),
    };
    const tx = {
      pedidoAlimentos: {
        create: jest.fn(async () => ({ id: 'g1', folio: 7 })),
        update: jest.fn(async () => ({})),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
      cliente: {
        findUnique: jest.fn(async () => ({ nombre: ' Ana ', telefono: '9211234567' })),
      },
      prospecto: { findUnique: jest.fn(async () => null) },
      producto: {
        findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in.map((id) => ({ id, aptInventario: existencias[id] ?? 99 })),
        ),
      },
    };
    let dia = 0;
    const pedidos = {
      // Cada dia cuesta lo que sus lineas: sin envio.
      crear: jest.fn(async () => ({ total: subtotal(lineasPorDia[dia++]).toNumber() })),
    };
    const servicio = new PedidosAlimentosService(
      prisma as never,
      carrito as never,
      pedidos as never,
      { asignables: jest.fn(async () => new Set()), bloquear: jest.fn() } as never,
    );
    return { servicio, prisma, carrito, tx, pedidos };
  }

  const base: CrearPedidoAlimentosDto = {
    modo: ModoAlimentos.SEMANA,
    dias: [],
    direccion: ' Calle 1, Centro ',
    lat: 18.1,
    lng: -94.4,
    referencia: '  porton verde ',
    recibe: '',
    horarioInicio: 13 * 60,
    horario: '1:00 – 1:30 PM',
  };

  it('crea un pedido normal a domicilio por dia, dentro de una sola transaccion', async () => {
    const { servicio, tx, pedidos } = armar([[linea('a', 2, 120)], [linea('b', 1, 45.5)]]);
    const res = await servicio.crear('cli-1', {
      ...base,
      dias: [
        {
          fecha: '2026-12-18',
          items: [{ productoId: 'a', cantidad: 2, instrucciones: ' sin  cebolla ' }],
        },
        { fecha: '2026-12-19', items: [{ productoId: 'b', cantidad: 1 }] },
      ],
    });

    // El folio es el de la cabecera ("A-7") y el total, lo que suman los pedidos.
    expect(res).toEqual({ id: 'g1', folio: 7, total: 165.5 });
    expect(tx.pedidoAlimentos.create.mock.calls[0]).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({
          duenioId: 'cli-1',
          nombreCliente: 'Ana',
          direccion: 'Calle 1, Centro',
          referencia: 'porton verde',
          recibe: null,
          horarioInicio: 780,
        }),
      }),
    ]);
    expect(tx.pedidoAlimentos.update).toHaveBeenCalledWith({
      where: { id: 'g1' },
      data: { total: D(165.5) },
    });

    expect(pedidos.crear).toHaveBeenCalledTimes(2);
    const [duenio, datos, mostrador, enCurso, dia] = pedidos.crear.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
      unknown,
      unknown,
      { grupoId: string; fecha: Date; instrucciones: Map<string, string | null> },
    ];
    expect(duenio).toBe('cli-1');
    expect(datos).toEqual({
      items: [{ productoId: 'a', cantidad: 2 }],
      metodoEntrega: 'DOMICILIO',
      metodoPago: 'EFECTIVO',
    });
    expect(mostrador).toBeUndefined();
    expect(enCurso).toBe(tx);
    expect(dia.grupoId).toBe('g1');
    expect(dia.fecha).toEqual(new Date('2026-12-18T00:00:00Z'));
    expect(dia.instrucciones.get('a')).toBe('sin cebolla');
  });

  it('no guarda productos que no son alimentos preparados', async () => {
    const { servicio, prisma, pedidos } = armar([[linea('a', 1, 30, 'Abarrotes')]]);
    await expect(
      servicio.crear('cli-1', {
        ...base,
        dias: [{ fecha: '2026-12-18', items: [{ productoId: 'a', cantidad: 1 }] }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(pedidos.crear).not.toHaveBeenCalled();
  });

  it('si algo se agoto no guarda nada', async () => {
    const { servicio, prisma, carrito } = armar([]);
    carrito.resolver.mockRejectedValueOnce(new ConflictException('agotado'));
    await expect(
      servicio.crear('cli-1', {
        ...base,
        modo: ModoAlimentos.UNICO,
        dias: [{ fecha: '2026-12-18', items: [{ productoId: 'a', cantidad: 1 }] }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('un platillo en cero no se pide y no se abre la transaccion', async () => {
    const { servicio, prisma, pedidos } = armar([[linea('a', 1, 30)]], { a: 0 });
    const intento = servicio.crear('cli-1', {
      ...base,
      modo: ModoAlimentos.UNICO,
      dias: [{ fecha: '2026-12-18', items: [{ productoId: 'a', cantidad: 1 }] }],
    });
    await expect(intento).rejects.toBeInstanceOf(ConflictException);
    await expect(intento).rejects.toMatchObject({
      response: { code: 'SIN_EXISTENCIA_ALIMENTOS' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(pedidos.crear).not.toHaveBeenCalled();
  });

  it('la semana entera se compara contra la existencia, no cada dia por separado', async () => {
    const { servicio, prisma } = armar([[linea('a', 2, 60)], [linea('a', 2, 60)]], { a: 3 });
    await expect(
      servicio.crear('cli-1', {
        ...base,
        dias: [
          { fecha: '2026-12-18', items: [{ productoId: 'a', cantidad: 2 }] },
          { fecha: '2026-12-19', items: [{ productoId: 'a', cantidad: 2 }] },
        ],
      }),
    ).rejects.toMatchObject({ response: { message: expect.stringContaining('quedan 3') } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('si a un dia no le alcanza el inventario, el error sale y la transaccion no se confirma', async () => {
    const { servicio, pedidos } = armar([[linea('a', 1, 30)], [linea('b', 1, 30)]]);
    pedidos.crear
      .mockResolvedValueOnce({ total: 30 })
      .mockRejectedValueOnce(new ConflictException('inventario insuficiente'));
    await expect(
      servicio.crear('cli-1', {
        ...base,
        dias: [
          { fecha: '2026-12-18', items: [{ productoId: 'a', cantidad: 1 }] },
          { fecha: '2026-12-19', items: [{ productoId: 'b', cantidad: 1 }] },
        ],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('instruccionesDelDia', () => {
  it('junta las instrucciones de un platillo repetido', () => {
    const mapa = instruccionesDelDia([
      { productoId: 'a', instrucciones: 'sin cebolla' },
      { productoId: 'a', instrucciones: ' salsa aparte ' },
      { productoId: 'b' },
    ]);
    expect(mapa.get('a')).toBe('sin cebolla salsa aparte');
    expect(mapa.get('b')).toBeNull();
  });
});

describe('direccionDeAlimentos', () => {
  it('lleva las llaves del checkout, con la linea del mapa en calle', () => {
    expect(
      direccionDeAlimentos(
        { direccion: ' Colonia Mayito, Villahermosa ', lat: 18, lng: -92.9, recibe: '  ' },
        { nombre: 'Ana', telefono: '9211234567' },
      ),
    ).toEqual({
      quienRecibe: 'Ana',
      telefono: '9211234567',
      calle: 'Colonia Mayito, Villahermosa',
      colonia: null,
      cp: null,
      ciudad: null,
      estado: null,
      referencias: null,
      lat: 18,
      lng: -92.9,
    });
  });
});

describe('direccionDeAlimentos con la colonia del pin', () => {
  const de = (direccion: string) =>
    direccionDeAlimentos(
      { direccion, colonia: 'Centro', cp: '86000', lat: 18, lng: -92.9 },
      { nombre: 'Ana', telefono: '9211234567' },
    );

  it('la guarda aparte para la cobertura y no la repite en la calle', () => {
    expect(de('Juárez 10, Centro, Villahermosa')).toMatchObject({
      calle: 'Juárez 10, Villahermosa',
      colonia: 'Centro',
      cp: '86000',
    });
  });

  it('si la linea es solo la colonia, la calle no queda vacia', () => {
    expect(de('Centro')).toMatchObject({ calle: 'Centro', colonia: 'Centro' });
  });
});

describe('pasos de una entrega de Alimentos', () => {
  it('avanzan en orden y terminan en Entregado', () => {
    expect(siguientePaso(EstadoAlimentos.CONFIRMADO)).toBe(EstadoAlimentos.EN_PREPARACION);
    expect(siguientePaso(EstadoAlimentos.LISTO_PARA_ENTREGA)).toBe(EstadoAlimentos.ENTREGADO);
    expect(siguientePaso(EstadoAlimentos.ENTREGADO)).toBeNull();
  });
});

describe('entregas en Operaciones', () => {
  const dia = (s: string) => new Date(`${s}T00:00:00Z`);
  const pedido = (folio: number, horarioInicio: number) => ({
    id: `p${folio}`,
    folio,
    duenioId: 'c',
    nombreCliente: 'Ana',
    modo: ModoAlimentos.SEMANA,
    direccion: 'Calle 1',
    lat: null,
    lng: null,
    referencia: null,
    recibe: 'Luis',
    horarioInicio,
    horario: 'x',
    total: D(0),
    creadoEn: new Date('2026-12-18T10:00:00Z'),
    items: [
      {
        id: 'i1',
        pedidoId: `p${folio}`,
        fecha: dia('2026-12-19'),
        productoId: 'a',
        nombre: 'Enchiladas',
        cantidad: 2,
        importe: D(150),
        instrucciones: 'sin crema',
      },
      {
        id: 'i2',
        pedidoId: `p${folio}`,
        fecha: dia('2026-12-20'),
        productoId: 'b',
        nombre: 'Agua',
        cantidad: 1,
        importe: D(20),
        instrucciones: null,
      },
    ],
  });
  const entrega = (folio: number, fecha: string, horarioInicio: number) => ({
    pedidoId: `p${folio}`,
    fecha: dia(fecha),
    estado: EstadoAlimentos.CONFIRMADO,
    actualizadoPor: null,
    actualizadoEn: new Date(),
    pedido: pedido(folio, horarioInicio),
  });

  it('cada entrega lleva solo los platillos de su dia y su importe', () => {
    const dto = aEntregaDto(entrega(1, '2026-12-19', 600));
    expect(dto).toMatchObject({
      folio: 1,
      fecha: '2026-12-19',
      importe: 150,
      siguiente: EstadoAlimentos.EN_PREPARACION,
      items: [{ nombre: 'Enchiladas', cantidad: 2, instrucciones: 'sin crema' }],
    });
  });

  it('van por dia y dentro del dia por horario', () => {
    const lista = [
      entrega(1, '2026-12-20', 420),
      entrega(2, '2026-12-19', 780),
      entrega(3, '2026-12-19', 600),
    ].sort(ordenEntregas);
    expect(lista.map((e) => e.pedido.folio)).toEqual([3, 2, 1]);
  });
});
