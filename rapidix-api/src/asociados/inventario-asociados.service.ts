import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EstadoAsociado, EstadoAutorizacion, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { AsociadosService } from './asociados.service';
import { ExistenciaDto } from './dto/asociados.dto';

export interface ExistenciaDelAsociadoDto {
  productoId: string;
  nombre: string;
  categoria: string;
  unidad: string;
  total: number;
  reservado: number;
  disponible: number;
  estado: 'DISPONIBLE' | 'SIN_EXISTENCIA';
  /** Autorizado y en oferta. Apagado, su existencia no cuenta ni se edita. */
  habilitado: boolean;
  /** Null si nunca la ha registrado. */
  actualizadoEn: string | null;
}

export interface ExistenciaGeneralDto {
  productoId: string;
  nombre: string;
  categoriaClave: string;
  categoria: string;
  unidad: string;
  total: number;
  reservado: number;
  disponible: number;
  asociados: {
    id: string;
    nombre: string;
    total: number;
    reservado: number;
    disponible: number;
    actualizadoEn: string;
  }[];
}

const AUTORIZADO = { activo: true, estado: EstadoAutorizacion.AUTORIZADO };

/** Productos vivos que piden existencia fisica (6.3): lo decide el catalogo. */
const CON_INVENTARIO = {
  eliminadoEn: null,
  activo: true,
  requiereInventario: true,
  categoria: { plataforma: { activa: true } },
} satisfies Prisma.ProductoWhereInput;

/**
 * Motor de inventario de los asociados (spec 05, 6). Lo que apartan y
 * sacan los pedidos lo escribe `ReservasAsociadosService`; nadie mas toca
 * `inventarios_asociados`.
 *
 * El inventario general no se guarda en ningun lado: se suma en vivo, asi que
 * no puede desfasarse de las existencias de cada asociado.
 */
@Injectable()
export class InventarioAsociadosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly asociados: AsociadosService,
  ) {}

  // ----------------------------------------------------------------
  // Consulta
  // ----------------------------------------------------------------

  /** Lo que tiene habilitado y lo que ya tenia existencia, aunque lo pausara. */
  async deAsociado(asociadoId: string): Promise<ExistenciaDelAsociadoDto[]> {
    const productos = await this.prisma.producto.findMany({
      where: {
        OR: [
          { ...CON_INVENTARIO, asociados: { some: { asociadoId, ...AUTORIZADO } } },
          { existenciasAsociados: { some: { asociadoId, total: { gt: 0 } } } },
        ],
      },
      include: {
        categoria: {
          include: {
            plataforma: { include: { asociados: { where: { asociadoId, ...AUTORIZADO } } } },
          },
        },
        asociados: { where: { asociadoId, ...AUTORIZADO } },
        existenciasAsociados: { where: { asociadoId } },
      },
      orderBy: { nombre: 'asc' },
    });
    return productos.flatMap((p) => {
      const fila = p.existenciasAsociados.at(0);
      const habilitado =
        !p.eliminadoEn &&
        p.activo &&
        p.requiereInventario &&
        p.categoria.plataforma.activa &&
        p.asociados.length > 0 &&
        p.categoria.plataforma.asociados.length > 0;
      if (!habilitado && !fila?.total) return [];
      const total = fila?.total ?? 0;
      const reservado = fila?.reservado ?? 0;
      return [
        {
          productoId: p.id,
          nombre: p.nombre,
          categoria: p.categoria.plataforma.nombre,
          unidad: p.unidad,
          total,
          reservado,
          disponible: total - reservado,
          estado: total > reservado ? ('DISPONIBLE' as const) : ('SIN_EXISTENCIA' as const),
          habilitado,
          actualizadoEn: fila?.actualizadoEn.toISOString() ?? null,
        },
      ];
    });
  }

  /**
   * Inventario general (spec 05, 6): por producto, la suma de lo publicable,
   * que es lo de asociados activos con el producto y su categoria habilitados.
   */
  async general(): Promise<ExistenciaGeneralDto[]> {
    const filas = await this.prisma.inventarioAsociado.findMany({
      where: {
        total: { gt: 0 },
        producto: CON_INVENTARIO,
        asociado: { estado: EstadoAsociado.ACTIVO },
      },
      include: {
        producto: { include: { categoria: { include: { plataforma: true } } } },
        asociado: {
          include: { categorias: { where: AUTORIZADO }, productos: { where: AUTORIZADO } },
        },
      },
      orderBy: { producto: { nombre: 'asc' } },
    });
    const porProducto = new Map<string, ExistenciaGeneralDto>();
    for (const f of filas) {
      const { producto: p, asociado: a } = f;
      const publicable =
        a.productos.some((x) => x.productoId === p.id) &&
        a.categorias.some((x) => x.plataformaClave === p.categoria.plataformaClave);
      if (!publicable) continue;
      const suma = porProducto.get(p.id) ?? {
        productoId: p.id,
        nombre: p.nombre,
        categoriaClave: p.categoria.plataformaClave,
        categoria: p.categoria.plataforma.nombre,
        unidad: p.unidad,
        total: 0,
        reservado: 0,
        disponible: 0,
        asociados: [],
      };
      suma.total += f.total;
      suma.reservado += f.reservado;
      suma.disponible += f.total - f.reservado;
      suma.asociados.push({
        id: a.id,
        nombre: a.nombreProveedor ?? a.nombreCompleto ?? a.telefono,
        total: f.total,
        reservado: f.reservado,
        disponible: f.total - f.reservado,
        actualizadoEn: f.actualizadoEn.toISOString(),
      });
      porProducto.set(p.id, suma);
    }
    return [...porProducto.values()];
  }

  // ----------------------------------------------------------------
  // Registro de existencias
  // ----------------------------------------------------------------

  /** Pone la cantidad total. Lo reservado no se toca y no se puede bajar de ahi. */
  async fijar(
    asociadoId: string,
    productoId: string,
    dto: ExistenciaDto,
    actor: UsuarioAutenticado,
  ): Promise<ExistenciaDelAsociadoDto[]> {
    await this.asociados.cambiar(asociadoId, actor, 'INVENTARIO', async (tx) => {
      const producto = await tx.producto.findFirst({
        where: {
          id: productoId,
          ...CON_INVENTARIO,
          categoria: {
            plataforma: { activa: true, asociados: { some: { asociadoId, ...AUTORIZADO } } },
          },
          asociados: { some: { asociadoId, ...AUTORIZADO } },
        },
        select: { nombre: true },
      });
      if (!producto) {
        throw new NotFoundException('Ese producto no está habilitado o no lleva inventario.');
      }
      await tx.inventarioAsociado.createMany({
        data: { asociadoId, productoId },
        skipDuplicates: true,
      });
      // Las condiciones van en el UPDATE: una reserva o una entrega pueden
      // entrar entre leer y escribir.
      const { count } = await tx.inventarioAsociado.updateMany({
        where: {
          asociadoId,
          productoId,
          total: dto.anterior,
          reservado: { lte: dto.cantidad },
        },
        data: { total: dto.cantidad },
      });
      if (count === 0) {
        const hoy = await tx.inventarioAsociado.findUniqueOrThrow({
          where: { asociadoId_productoId: { asociadoId, productoId } },
        });
        if (hoy.total !== dto.anterior) {
          throw new ConflictException({
            statusCode: 409,
            code: 'EXISTENCIA_CAMBIO',
            message: `La existencia de ${producto.nombre} cambió: ahora es ${hoy.total}. Revísala.`,
          });
        }
        throw new BadRequestException(
          `Hay ${hoy.reservado} reservadas en pedidos: no puedes poner menos.`,
        );
      }
      return `${producto.nombre}: ${dto.anterior} → ${dto.cantidad}`;
    });
    return this.deAsociado(asociadoId);
  }
}
