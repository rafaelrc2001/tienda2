import { ConflictException, BadRequestException } from '@nestjs/common';
import { EstadoAlimentos, ModoAlimentos, Prisma } from '@prisma/client';
import {
  PedidosAlimentosService,
  aEntregaDto,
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

  function armar(lineasPorDia: ReturnType<typeof linea>[][]) {
    let llamada = 0;
    const carrito = {
      resolver: jest.fn(async () => {
        const lineas = lineasPorDia[llamada++];
        return {
          lineas,
          subtotal: lineas.reduce((s, l) => s.add(l.importe), D(0)),
        };
      }),
    };
    const prisma = {
      pedidoAlimentos: {
        create: jest.fn(async ({ data }: { data: { total: Prisma.Decimal } }) => ({
          id: 'p1',
          folio: 7,
          total: data.total,
        })),
      },
      cliente: { findUnique: jest.fn(async () => ({ nombre: ' Ana ' })) },
      prospecto: { findUnique: jest.fn(async () => null) },
    };
    const servicio = new PedidosAlimentosService(prisma as never, carrito as never);
    return { servicio, prisma, carrito };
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

  it('guarda cada platillo con su dia, su importe y sus instrucciones', async () => {
    const { servicio, prisma } = armar([[linea('a', 2, 120)], [linea('b', 1, 45.5)]]);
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

    expect(res).toEqual({ id: 'p1', folio: 7, total: 165.5 });
    const data = prisma.pedidoAlimentos.create.mock.calls[0][0].data as unknown as Record<
      string,
      unknown
    > & {
      items: { create: Record<string, unknown>[] };
    };
    expect(data).toMatchObject({
      duenioId: 'cli-1',
      nombreCliente: 'Ana',
      direccion: 'Calle 1, Centro',
      referencia: 'porton verde',
      recibe: null,
      horarioInicio: 780,
    });
    expect(data.items.create).toEqual([
      expect.objectContaining({
        productoId: 'a',
        cantidad: 2,
        fecha: new Date('2026-12-18T00:00:00Z'),
        instrucciones: 'sin cebolla',
      }),
      expect.objectContaining({ productoId: 'b', instrucciones: null }),
    ]);
    // Una entrega por dia, que es lo que avanza Operaciones.
    expect(data.entregas).toEqual({
      create: [
        { fecha: new Date('2026-12-18T00:00:00Z') },
        { fecha: new Date('2026-12-19T00:00:00Z') },
      ],
    });
  });

  it('no guarda productos que no son alimentos preparados', async () => {
    const { servicio, prisma } = armar([[linea('a', 1, 30, 'Abarrotes')]]);
    await expect(
      servicio.crear('cli-1', {
        ...base,
        dias: [{ fecha: '2026-12-18', items: [{ productoId: 'a', cantidad: 1 }] }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.pedidoAlimentos.create).not.toHaveBeenCalled();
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
    expect(prisma.pedidoAlimentos.create).not.toHaveBeenCalled();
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
