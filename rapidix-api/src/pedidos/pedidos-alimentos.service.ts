import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EstadoAlimentos, MetodoEntrega, MetodoPago, ModoAlimentos, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  esCategoriaAlimentos,
  faltantesDeAlimentos,
  mensajeSinExistencia,
} from '../catalogo/alimentos';
import { MotorAsignacionService } from '../asociados/motor-asignacion.service';
import { CarritoService } from './carrito.service';
import { PedidosService } from './pedidos.service';
import {
  CrearPedidoAlimentosDto,
  DiaPedidoAlimentosDto,
  LineaAlimentoDto,
} from './dto/carrito.dto';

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
 * Las instrucciones de un dia, por producto. `resolver` junta un producto
 * repetido en una linea; sus instrucciones se juntan igual.
 */
export function instruccionesDelDia(
  items: Pick<LineaAlimentoDto, 'productoId' | 'instrucciones'>[],
): Map<string, string | null> {
  const porProducto = new Map<string, string | null>();
  for (const productoId of new Set(items.map((i) => i.productoId))) {
    porProducto.set(
      productoId,
      textoOpcional(
        items
          .filter((x) => x.productoId === productoId)
          .map((x) => x.instrucciones ?? '')
          .join(' '),
      ),
    );
  }
  return porProducto;
}

/**
 * La direccion que se congela en cada pedido, con las mismas llaves que la del
 * checkout para que Operaciones, Rutas y Finanzas la lean igual. La pantalla de
 * Alimentos da un punto del mapa y su nombre en una sola linea: va en `calle`,
 * sin la colonia cuando viene aparte, para que no se lea dos veces.
 */
export function direccionDeAlimentos(
  dto: Pick<
    CrearPedidoAlimentosDto,
    'direccion' | 'colonia' | 'cp' | 'lat' | 'lng' | 'referencia' | 'recibe'
  >,
  cliente: { nombre: string | null; telefono: string },
): Prisma.InputJsonObject {
  const linea = dto.direccion.trim();
  const colonia = textoOpcional(dto.colonia);
  const sinColonia = linea
    .split(', ')
    .filter((parte) => parte !== colonia)
    .join(', ');
  return {
    quienRecibe: textoOpcional(dto.recibe) ?? textoOpcional(cliente.nombre),
    telefono: cliente.telefono,
    calle: sinColonia || linea,
    colonia,
    cp: dto.cp ?? null,
    ciudad: null,
    estado: null,
    referencias: textoOpcional(dto.referencia),
    lat: dto.lat ?? null,
    lng: dto.lng ?? null,
  };
}

/**
 * Guarda los pedidos de Alimentos Preparados.
 *
 * Cada dia es un pedido normal a domicilio (`PedidosService.crear`): aparta ATP
 * **siempre**, aunque el control de inventario este apagado (sin existencia
 * no se pide: 409 `SIN_EXISTENCIA_ALIMENTOS`), se agota solo al llegar a cero y
 * sigue por Operaciones, Rutas, cortes y cashback como cualquier compra. No
 * cobra envio. Todos los dias van en una sola transaccion: si a uno no le
 * alcanza el inventario o algo se agoto, no se guarda ninguno.
 *
 * La cabecera (`PedidoAlimentos`) junta los dias y da el folio corto que cita
 * el mensaje de WhatsApp.
 */
@Injectable()
export class PedidosAlimentosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly carrito: CarritoService,
    private readonly pedidos: PedidosService,
    private readonly asignacion: MotorAsignacionService,
  ) {}

  async crear(duenioId: string, dto: CrearPedidoAlimentosDto): Promise<PedidoAlimentosCreadoDto> {
    const motivo = motivoDiasInvalidos(dto.modo, dto.dias);
    if (motivo) throw new BadRequestException(motivo);

    // Antes de abrir la transaccion: lo borrado revienta aqui con su mensaje, y
    // se comprueba que todo sea de la categoria.
    // Lo agotado no revienta aqui: abajo se ve si lo puede surtir un asociado, y
    // lo que el panel deshabilito a mano lo rechaza `PedidosService.crear`.
    const resueltos = await Promise.all(
      dto.dias.map((d) => this.carrito.resolver(d.items, null, true)),
    );

    // La ruta es solo para platillos: un producto de la Tienda no se pide por aqui.
    const ajenos = resueltos
      .flatMap((c) => c.lineas)
      .filter((l) => !esCategoriaAlimentos(l.categoria));
    if (ajenos.length > 0) {
      throw new BadRequestException(
        `Estos productos no son alimentos preparados: ${[...new Set(ajenos.map((l) => l.nombre))].join(', ')}.`,
      );
    }

    // Sin existencia no se pide, este encendido o no `controlInventario`. Aqui
    // es para dar un mensaje con lo que queda; quien de verdad impide el
    // negativo es la guardia del `UPDATE` al apartar (`registrarVenta`), que
    // tambien frena dos pedidos simultaneos por el ultimo platillo.
    const lineas = resueltos.flatMap((c) => c.lineas);
    const existencias = await this.prisma.producto.findMany({
      where: { id: { in: [...new Set(lineas.map((l) => l.productoId))] } },
      select: { id: true, aptInventario: true },
    });
    const faltantes = faltantesDeAlimentos(
      lineas,
      new Map(existencias.map((p) => [p.id, p.aptInventario])),
    );
    // Primero la bodega; lo que no le alcance lo puede surtir un asociado, dia
    // por dia (`PedidosService.crear` decide cada uno y revisa la zona).
    const asignables = await this.asignacion.asignables(faltantes.map((f) => f.productoId));
    const conAsociados = faltantes.length > 0;
    if (faltantes.some((f) => !asignables.has(f.productoId))) {
      throw new ConflictException({
        statusCode: 409,
        code: 'SIN_EXISTENCIA_ALIMENTOS',
        message: mensajeSinExistencia(faltantes),
      });
    }

    // Un asociado cubre una zona: sin el punto no se sabe si le toca.
    if (conAsociados && (dto.lat == null || dto.lng == null)) {
      throw new ConflictException({
        statusCode: 409,
        code: 'UBICACION_REQUERIDA',
        message: 'Marca en el mapa dónde entregamos para saber quién puede llevar tu pedido.',
      });
    }

    const duenio = await this.duenio(duenioId);
    const direccion = direccionDeAlimentos(dto, duenio);

    return this.prisma.$transaction(
      async (tx) => {
        // Antes de tocar otra fila: ver `MotorAsignacionService.bloquear`.
        if (conAsociados) await this.asignacion.bloquear(tx);
        const grupo = await tx.pedidoAlimentos.create({
          data: {
            duenioId,
            nombreCliente: textoOpcional(duenio.nombre),
            modo: dto.modo,
            direccion: dto.direccion.trim(),
            lat: dto.lat ?? null,
            lng: dto.lng ?? null,
            referencia: textoOpcional(dto.referencia),
            recibe: textoOpcional(dto.recibe),
            horarioInicio: dto.horarioInicio,
            horario: dto.horario.trim(),
            // Se llena al final con lo que sumen los pedidos.
            total: 0,
          },
          select: { id: true, folio: true },
        });

        let total = new Decimal(0);
        for (const dia of dto.dias) {
          const pedido = await this.pedidos.crear(
            duenioId,
            {
              items: dia.items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad })),
              metodoEntrega: MetodoEntrega.DOMICILIO,
              // Se paga al recibir, como venia diciendo el mensaje de WhatsApp.
              metodoPago: MetodoPago.EFECTIVO,
            },
            undefined,
            tx,
            {
              grupoId: grupo.id,
              fecha: aFecha(dia.fecha),
              horarioInicio: dto.horarioInicio,
              horario: dto.horario.trim(),
              direccion,
              instrucciones: instruccionesDelDia(dia.items),
            },
          );
          total = total.add(pedido.total);
        }

        await tx.pedidoAlimentos.update({
          where: { id: grupo.id },
          data: { total: total.toDecimalPlaces(2) },
        });
        return { id: grupo.id, folio: grupo.folio, total: total.toDecimalPlaces(2).toNumber() };
      },
      // Una semana son hasta siete pedidos con su inventario: mas que los 5 s por defecto.
      { timeout: 30_000 },
    );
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
  private async duenio(id: string): Promise<{ nombre: string | null; telefono: string }> {
    const datos = { nombre: true, telefono: true } as const;
    const quien =
      (await this.prisma.cliente.findUnique({ where: { id }, select: datos })) ??
      (await this.prisma.prospecto.findUnique({ where: { id }, select: datos }));
    if (!quien) throw new NotFoundException('Cliente no encontrado');
    return quien;
  }
}
