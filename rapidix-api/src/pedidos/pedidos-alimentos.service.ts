import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EstadoAlimentos, ModoAlimentos, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { esCategoriaAlimentos } from '../catalogo/alimentos';
import { CarritoService } from './carrito.service';
import { CrearPedidoAlimentosDto, DiaPedidoAlimentosDto } from './dto/carrito.dto';

const Decimal = Prisma.Decimal;

/** Respuesta de POST /alimentos/pedidos: lo que necesita el mensaje de WhatsApp. */
export interface PedidoAlimentosCreadoDto {
  id: string;
  folio: number;
  total: number;
}

/**
 * Por que los dias de un pedido de Alimentos no se pueden guardar; null si se
 * puede. En "Pedido unico" va un solo dia, y ningun dia se repite: la pantalla
 * junta los platillos de un dia en una sola entrega.
 */
export function motivoDiasInvalidos(
  modo: ModoAlimentos,
  dias: Pick<DiaPedidoAlimentosDto, 'fecha'>[],
): string | null {
  if (modo === ModoAlimentos.UNICO && dias.length !== 1) {
    return 'Un pedido único es de un solo día';
  }
  if (new Set(dias.map((d) => d.fecha)).size !== dias.length) {
    return 'Hay un día repetido en el pedido';
  }
  return null;
}

/** El texto libre como se guarda: sin espacios de sobra y null si queda vacio. */
export function textoOpcional(texto?: string | null): string | null {
  return texto?.replace(/\s+/g, ' ').trim() || null;
}

/** `2026-12-19` como se guarda en una columna DATE: medianoche UTC. */
function aFecha(dia: string): Date {
  return new Date(`${dia}T00:00:00Z`);
}

/** Y de vuelta, para el cable. */
function deFecha(fecha: Date): string {
  return fecha.toISOString().slice(0, 10);
}

/** Los pasos de una entrega de Alimentos, en orden. */
export const PASOS_ALIMENTOS: EstadoAlimentos[] = [
  EstadoAlimentos.CONFIRMADO,
  EstadoAlimentos.EN_PREPARACION,
  EstadoAlimentos.PREPARADO,
  EstadoAlimentos.LISTO_PARA_ENTREGA,
  EstadoAlimentos.ENTREGADO,
];

/** El paso que toca despues de `estado`; null si ya se entrego. */
export function siguientePaso(estado: EstadoAlimentos): EstadoAlimentos | null {
  return PASOS_ALIMENTOS[PASOS_ALIMENTOS.indexOf(estado) + 1] ?? null;
}

const NOMBRE_PASO: Record<EstadoAlimentos, string> = {
  CONFIRMADO: 'Confirmado',
  EN_PREPARACION: 'En preparación',
  PREPARADO: 'Preparado',
  LISTO_PARA_ENTREGA: 'Listo para entrega',
  ENTREGADO: 'Entregado',
};

/**
 * Una entrega de Alimentos como la pinta Operaciones: un dia de un pedido, con
 * solo los platillos de ese dia. `importe` es lo que suman, ya calculado.
 */
export interface EntregaAlimentosDto {
  pedidoId: string;
  folio: number;
  fecha: string;
  horario: string;
  clienteNombre: string | null;
  direccion: string;
  lat: number | null;
  lng: number | null;
  referencia: string | null;
  recibe: string | null;
  estado: EstadoAlimentos;
  siguiente: EstadoAlimentos | null;
  importe: number;
  creadoEn: string;
  items: {
    productoId: string;
    nombre: string;
    cantidad: number;
    importe: number;
    instrucciones: string | null;
  }[];
}

type EntregaConPedido = Prisma.EntregaAlimentosGetPayload<{
  include: { pedido: { include: { items: true } } };
}>;

/** Del dia mas proximo al mas lejano y, dentro del dia, por horario: el orden en que se cocina. */
export function ordenEntregas(a: EntregaConPedido, b: EntregaConPedido): number {
  return (
    a.fecha.getTime() - b.fecha.getTime() ||
    a.pedido.horarioInicio - b.pedido.horarioInicio ||
    a.pedido.folio - b.pedido.folio
  );
}

export function aEntregaDto(e: EntregaConPedido): EntregaAlimentosDto {
  // Solo los platillos de este dia: los demas son otras entregas.
  const items = e.pedido.items.filter((i) => i.fecha.getTime() === e.fecha.getTime());
  return {
    pedidoId: e.pedidoId,
    folio: e.pedido.folio,
    fecha: deFecha(e.fecha),
    horario: e.pedido.horario,
    clienteNombre: e.pedido.nombreCliente,
    direccion: e.pedido.direccion,
    lat: e.pedido.lat,
    lng: e.pedido.lng,
    referencia: e.pedido.referencia,
    recibe: e.pedido.recibe,
    estado: e.estado,
    siguiente: siguientePaso(e.estado),
    importe: items.reduce((s, i) => s.add(i.importe), new Decimal(0)).toNumber(),
    creadoEn: e.pedido.creadoEn.toISOString(),
    items: items.map((i) => ({
      productoId: i.productoId,
      nombre: i.nombre,
      cantidad: i.cantidad,
      importe: i.importe.toNumber(),
      instrucciones: i.instrucciones,
    })),
  };
}

/**
 * Guarda los pedidos de Alimentos Preparados.
 *
 * El precio sale de `CarritoService.resolver`, igual que la valoracion de la
 * pantalla: lo que se guarda es lo que el cliente vio. `resolver` lanza si algo
 * se agoto o se borro mientras armaba el pedido, y entonces no se guarda nada.
 */
@Injectable()
export class PedidosAlimentosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly carrito: CarritoService,
  ) {}

  async crear(duenioId: string, dto: CrearPedidoAlimentosDto): Promise<PedidoAlimentosCreadoDto> {
    const motivo = motivoDiasInvalidos(dto.modo, dto.dias);
    if (motivo) throw new BadRequestException(motivo);

    const resueltos = await Promise.all(dto.dias.map((d) => this.carrito.resolver(d.items)));

    // La ruta es solo para platillos: un producto de la Tienda no se pide por aqui.
    const ajenos = resueltos
      .flatMap((c) => c.lineas)
      .filter((l) => !esCategoriaAlimentos(l.categoria));
    if (ajenos.length > 0) {
      throw new BadRequestException(
        `Estos productos no son alimentos preparados: ${[...new Set(ajenos.map((l) => l.nombre))].join(', ')}.`,
      );
    }

    const items = resueltos.flatMap((carrito, i) => {
      const dia = dto.dias[i];
      // `resolver` junta un producto repetido en una linea; sus instrucciones se juntan igual.
      const instrucciones = (productoId: string): string | null =>
        textoOpcional(
          dia.items
            .filter((x) => x.productoId === productoId)
            .map((x) => x.instrucciones ?? '')
            .join(' '),
        );
      return carrito.lineas.map((l) => ({
        fecha: aFecha(dia.fecha),
        productoId: l.productoId,
        nombre: l.nombre,
        cantidad: l.cantidad,
        importe: l.importe.toDecimalPlaces(2),
        instrucciones: instrucciones(l.productoId),
      }));
    });
    const total = resueltos.reduce((s, c) => s.add(c.subtotal), new Decimal(0));

    const pedido = await this.prisma.pedidoAlimentos.create({
      data: {
        duenioId,
        nombreCliente: await this.nombreDe(duenioId),
        modo: dto.modo,
        direccion: dto.direccion.trim(),
        lat: dto.lat ?? null,
        lng: dto.lng ?? null,
        referencia: textoOpcional(dto.referencia),
        recibe: textoOpcional(dto.recibe),
        horarioInicio: dto.horarioInicio,
        horario: dto.horario.trim(),
        total: total.toDecimalPlaces(2),
        items: { create: items },
        // Una entrega por dia: es lo que avanza Operaciones.
        entregas: { create: dto.dias.map((d) => ({ fecha: aFecha(d.fecha) })) },
      },
      select: { id: true, folio: true, total: true },
    });
    return { id: pedido.id, folio: pedido.folio, total: pedido.total.toNumber() };
  }

  /** Operaciones: las entregas que faltan por dar, en el orden en que se cocinan. */
  async pendientes(): Promise<EntregaAlimentosDto[]> {
    const entregas = await this.prisma.entregaAlimentos.findMany({
      where: { estado: { not: EstadoAlimentos.ENTREGADO } },
      include: { pedido: { include: { items: true } } },
      orderBy: { fecha: 'asc' },
      take: 500,
    });
    return entregas.sort(ordenEntregas).map(aEntregaDto);
  }

  /**
   * Da el siguiente paso de una entrega. Solo vale el que toca: si alguien mas
   * ya lo dio, responde 409 `PASO_INVALIDO` y la pantalla recarga. El
   * `updateMany` con el estado leido evita que dos clics den el mismo paso.
   */
  async avanzar(
    pedidoId: string,
    fecha: string,
    destino: EstadoAlimentos,
    quien: string,
  ): Promise<EntregaAlimentosDto> {
    const clave = { pedidoId_fecha: { pedidoId, fecha: aFecha(fecha) } };
    const entrega = await this.prisma.entregaAlimentos.findUnique({ where: clave });
    if (!entrega) throw new NotFoundException('No encontramos esa entrega de alimentos.');

    const cambio =
      siguientePaso(entrega.estado) === destino
        ? await this.prisma.entregaAlimentos.updateMany({
            where: { pedidoId, fecha: aFecha(fecha), estado: entrega.estado },
            data: { estado: destino, actualizadoPor: quien },
          })
        : { count: 0 };
    if (cambio.count === 0) {
      const vigente = await this.prisma.entregaAlimentos.findUnique({ where: clave });
      throw new ConflictException({
        statusCode: 409,
        code: 'PASO_INVALIDO',
        message: `Esta entrega ya está en "${NOMBRE_PASO[vigente?.estado ?? entrega.estado]}".`,
      });
    }

    const actualizada = await this.prisma.entregaAlimentos.findUniqueOrThrow({
      where: clave,
      include: { pedido: { include: { items: true } } },
    });
    return aEntregaDto(actualizada);
  }

  /** El dueno puede ser cliente o prospecto (ver `PedidoAlimentos`). */
  private async nombreDe(id: string): Promise<string | null> {
    const cliente = await this.prisma.cliente.findUnique({
      where: { id },
      select: { nombre: true },
    });
    if (cliente) return textoOpcional(cliente.nombre);
    const prospecto = await this.prisma.prospecto.findUnique({
      where: { id },
      select: { nombre: true },
    });
    return textoOpcional(prospecto?.nombre);
  }
}
