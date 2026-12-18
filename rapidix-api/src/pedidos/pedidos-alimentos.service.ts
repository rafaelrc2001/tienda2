import { BadRequestException, Injectable } from '@nestjs/common';
import { ModoAlimentos, Prisma } from '@prisma/client';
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
        fecha: new Date(`${dia.fecha}T00:00:00Z`),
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
      },
      select: { id: true, folio: true, total: true },
    });
    return { id: pedido.id, folio: pedido.folio, total: pedido.total.toNumber() };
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
