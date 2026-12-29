import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BaseCalculo, Prisma, Producto, TipoGanancia, UnidadCalculo } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import {
  ActualizarCategoriaPlataformaDto,
  ActualizarProductoAsociadosDto,
  CrearCategoriaPlataformaDto,
  CrearProductoAsociadosDto,
  GananciaDto,
  SimularGananciaDto,
} from './dto/catalogo-asociados.dto';
import {
  calcularComision,
  calcularGanancia,
  Condiciones,
  mismasCondiciones,
  motivoCondicionesInvalidas,
} from './ganancias';
import { auditar, describirCambios } from './auditoria';
import { modeloDe, motivoModeloInvalido } from './motor-financiero';

const Decimal = Prisma.Decimal;

export interface CategoriaPlataformaDto {
  clave: string;
  nombre: string;
  orden: number;
  /** Sus productos se dan de alta en Productos, no aqui. */
  enTienda: boolean;
  requiereInventario: boolean;
  permiteAsignacion: boolean;
  requiereFondeo: boolean;
  modeloPorDefecto: string | null;
  activa: boolean;
  totalProductos: number;
}

export interface ModeloFinancieroDto {
  clave: string;
  nombre: string;
  descripcion: string;
}

export interface CondicionesDto {
  tipo: TipoGanancia;
  valor: number;
  base: BaseCalculo | null;
  unidad: UnidadCalculo;
  modelo: string;
  comisionPlataforma: { tipo: TipoGanancia; valor: number } | null;
}

export interface VersionGananciaDto extends CondicionesDto {
  version: number;
  vigenteDesde: string;
  /** Null = es la vigente. */
  vigenteHasta: string | null;
  creadoPor: string;
}

export interface ProductoAsociadosDto {
  id: string;
  nombre: string;
  descripcion: string | null;
  categoria: { clave: string; nombre: string };
  /** Familia de la Tienda (Carnes, Abarrotes...). */
  familia: string;
  enTienda: boolean;
  precioVenta: number;
  costoBase: number;
  /** Null = sin configurar: no se ofrece a los asociados. */
  ganancia: CondicionesDto | null;
  requiereInventario: boolean;
  permiteAsignacion: boolean;
  requiereFondeo: boolean;
  activo: boolean;
}

const UNIDADES: Record<UnidadCalculo, string> = {
  OPERACION: 'por operación',
  UNIDAD_ENTREGADA: 'por unidad entregada',
  PEDIDO: 'por pedido',
  ENTREGA_COMPLETADA: 'por entrega completada',
  TRAMITE: 'por trámite',
};
const BASES: Record<BaseCalculo, string> = {
  IMPORTE_OPERACION: 'del importe de la operación',
  PRECIO_VENTA: 'del precio de venta',
  COSTO_BASE: 'del costo base',
  IMPORTE_DEPOSITADO: 'del importe depositado',
};

/** Las condiciones en una frase, con todo lo que las distingue. */
function textoCondiciones(c: CondicionesDto | null, modelos: Map<string, string>): string | null {
  if (!c) return null;
  const valor = (tipo: TipoGanancia, n: number): string =>
    tipo === TipoGanancia.PORCENTAJE ? `${n}%` : `$${n.toFixed(2)}`;
  return [
    [valor(c.tipo, c.valor), c.base && BASES[c.base], UNIDADES[c.unidad]].filter(Boolean).join(' '),
    c.comisionPlataforma &&
      `comisión ${valor(c.comisionPlataforma.tipo, c.comisionPlataforma.valor)}`,
    `modelo «${modelos.get(c.modelo) ?? c.modelo}»`,
  ]
    .filter(Boolean)
    .join(', ');
}

const CON_CATEGORIA = {
  categoria: { include: { plataforma: { select: { clave: true, nombre: true, enTienda: true } } } },
} satisfies Prisma.ProductoInclude;
type ProductoConCategoria = Prisma.ProductoGetPayload<{ include: typeof CON_CATEGORIA }>;

/**
 * Catalogo general del Centro de Asociados y configuracion de ganancias
 * (spec 05, seccion 4). Es el unico que escribe las condiciones comerciales:
 * lo vigente en `productos` y su version en `reglas_comisiones`, juntos.
 */
@Injectable()
export class CatalogoAsociadosService {
  constructor(private readonly prisma: PrismaService) {}

  // ----------------------------------------------------------------
  // Categorias y modelos
  // ----------------------------------------------------------------

  async categorias(): Promise<CategoriaPlataformaDto[]> {
    const [filas, familias] = await Promise.all([
      this.prisma.categoriaPlataforma.findMany({ orderBy: [{ orden: 'asc' }, { nombre: 'asc' }] }),
      this.prisma.categoria.findMany({
        select: {
          plataformaClave: true,
          _count: { select: { productos: { where: { eliminadoEn: null } } } },
        },
      }),
    ]);
    const totales = new Map<string, number>();
    for (const f of familias) {
      totales.set(f.plataformaClave, (totales.get(f.plataformaClave) ?? 0) + f._count.productos);
    }
    return filas.map((c) => ({
      clave: c.clave,
      nombre: c.nombre,
      orden: c.orden,
      enTienda: c.enTienda,
      requiereInventario: c.requiereInventario,
      permiteAsignacion: c.permiteAsignacion,
      requiereFondeo: c.requiereFondeo,
      modeloPorDefecto: c.modeloPorDefecto,
      activa: c.activa,
      totalProductos: totales.get(c.clave) ?? 0,
    }));
  }

  modelos(): Promise<ModeloFinancieroDto[]> {
    return this.prisma.reglaFinanciera.findMany({
      where: { activa: true },
      orderBy: { orden: 'asc' },
      select: { clave: true, nombre: true, descripcion: true },
    });
  }

  /** Tambien los inactivos: la auditoria habla de lo que hubo. */
  private async nombresDeModelos(tx: Prisma.TransactionClient): Promise<Map<string, string>> {
    const filas = await tx.reglaFinanciera.findMany({ select: { clave: true, nombre: true } });
    return new Map(filas.map((m) => [m.clave, m.nombre]));
  }

  /** Alta de una categoria nueva, con la familia de la que colgaran sus productos. */
  async crearCategoria(
    dto: CrearCategoriaPlataformaDto,
    usuario: UsuarioAutenticado,
  ): Promise<CategoriaPlataformaDto[]> {
    const nombre = dto.nombre.trim().replace(/\s+/g, ' ');
    const clave = nombre
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    if (!clave) throw new BadRequestException('El nombre necesita letras o números.');

    const repetida = await this.prisma.categoria.findFirst({
      where: { nombre: { equals: nombre, mode: 'insensitive' } },
      select: { id: true },
    });
    if (repetida) throw this.categoriaRepetida();

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.categoriaPlataforma.create({
          data: {
            clave,
            nombre,
            requiereInventario: dto.requiereInventario ?? false,
            permiteAsignacion: dto.permiteAsignacion ?? true,
            requiereFondeo: dto.requiereFondeo ?? false,
            familias: { create: { nombre } },
          },
        });
        await auditar(tx, usuario, {
          accion: 'CENTRO_CATEGORIA',
          detalle: `Categoría nueva: ${nombre}`,
        });
      });
    } catch (fallo) {
      if (fallo instanceof Prisma.PrismaClientKnownRequestError && fallo.code === 'P2002') {
        throw this.categoriaRepetida();
      }
      throw fallo;
    }
    return this.categorias();
  }

  private categoriaRepetida(): ConflictException {
    return new ConflictException({
      statusCode: 409,
      code: 'CATEGORIA_DUPLICADA',
      message: 'Ya existe una categoría o familia con ese nombre.',
    });
  }

  async actualizarCategoria(
    clave: string,
    dto: ActualizarCategoriaPlataformaDto,
    usuario: UsuarioAutenticado,
  ): Promise<CategoriaPlataformaDto[]> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "clave" FROM "categorias_plataforma" WHERE "clave" = ${clave} FOR UPDATE`;
      const antes = await tx.categoriaPlataforma.findUnique({ where: { clave } });
      if (!antes) throw new NotFoundException('Categoría no encontrada');
      const ahora = await tx.categoriaPlataforma.update({
        where: { clave },
        data: {
          orden: dto.orden,
          requiereInventario: dto.requiereInventario,
          permiteAsignacion: dto.permiteAsignacion,
          requiereFondeo: dto.requiereFondeo,
          activa: dto.activa,
        },
      });
      const cambios = describirCambios([
        ['Orden', antes.orden, ahora.orden],
        ['Requiere inventario', antes.requiereInventario, ahora.requiereInventario],
        ['Permite asignación', antes.permiteAsignacion, ahora.permiteAsignacion],
        ['Requiere fondeo', antes.requiereFondeo, ahora.requiereFondeo],
        ['Activa', antes.activa, ahora.activa],
      ]);
      if (!cambios) return;
      await auditar(tx, usuario, {
        accion: 'CENTRO_CATEGORIA',
        detalle: `Categoría ${ahora.nombre} · ${cambios}`,
      });
    });
    return this.categorias();
  }

  // ----------------------------------------------------------------
  // Productos
  // ----------------------------------------------------------------

  async productos(): Promise<ProductoAsociadosDto[]> {
    const filas = await this.prisma.producto.findMany({
      where: { eliminadoEn: null },
      include: CON_CATEGORIA,
      orderBy: [
        { categoria: { plataforma: { orden: 'asc' } } },
        { categoria: { nombre: 'asc' } },
        { nombre: 'asc' },
      ],
    });
    return filas.map((p) => CatalogoAsociadosService.aDto(p));
  }

  async crearProducto(
    dto: CrearProductoAsociadosDto,
    usuario: UsuarioAutenticado,
  ): Promise<ProductoAsociadosDto> {
    const condiciones = await this.exigirCondiciones(dto.ganancia);
    const { familiaId, categoria } = await this.familiaDeServicio(dto.categoria);
    const permiteAsignacion = dto.permiteAsignacion ?? categoria.permiteAsignacion;
    const motivo = motivoModeloInvalido(condiciones, { enTienda: false, permiteAsignacion });
    if (motivo) throw new BadRequestException(motivo);

    return this.prisma.$transaction(async (tx) => {
      const { id } = await tx.producto.create({
        data: {
          nombre: dto.nombre.trim(),
          categoriaId: familiaId,
          unidad: 'servicio',
          descripcion: dto.descripcion?.trim() || null,
          precioVenta: dto.precioVenta ?? 0,
          precioCosto: dto.costoBase ?? 0,
          // Fuera de bodega no hay cashback que calcular.
          aplicaCashback: false,
          requiereInventario: dto.requiereInventario ?? categoria.requiereInventario,
          permiteAsignacion,
          requiereFondeo: dto.requiereFondeo ?? categoria.requiereFondeo,
          activo: dto.activo ?? true,
        },
        select: { id: true },
      });
      await this.versionar(tx, id, condiciones, usuario);
      const nuevo = await this.leer(tx, id);
      const ganancia = textoCondiciones(nuevo.ganancia, await this.nombresDeModelos(tx));
      await auditar(tx, usuario, {
        accion: 'CENTRO_PRODUCTO',
        detalle: `Producto nuevo: ${nuevo.nombre} · Ganancia: ${ganancia}`,
      });
      return nuevo;
    });
  }

  async actualizarProducto(
    id: string,
    dto: ActualizarProductoAsociadosDto,
    usuario: UsuarioAutenticado,
  ): Promise<ProductoAsociadosDto> {
    const condiciones = dto.ganancia ? await this.exigirCondiciones(dto.ganancia) : null;
    const actual = await this.leer(this.prisma, id);

    // Los datos de una mercancia se editan en Productos, que valida sus
    // precios por volumen, IVA y subgrupo. Aqui solo se decide lo comercial.
    const tocaFicha =
      dto.nombre !== undefined ||
      dto.descripcion !== undefined ||
      dto.categoria !== undefined ||
      dto.precioVenta !== undefined ||
      dto.costoBase !== undefined;
    if (actual.enTienda && tocaFicha) {
      throw new BadRequestException(
        'El nombre, el precio y la categoría de este producto se editan en Productos.',
      );
    }
    const familia =
      dto.categoria !== undefined && dto.categoria !== actual.categoria.clave
        ? await this.familiaDeServicio(dto.categoria)
        : null;

    return this.prisma.$transaction(async (tx) => {
      // Bloqueado: lo que se audita como «antes» es lo que de verdad habia.
      await tx.$queryRaw`SELECT "id" FROM "productos" WHERE "id" = ${id} FOR UPDATE`;
      const antes = await this.leer(tx, id);
      await tx.producto.update({
        where: { id },
        data: {
          nombre: dto.nombre?.trim(),
          ...(dto.descripcion !== undefined && { descripcion: dto.descripcion.trim() || null }),
          categoriaId: familia?.familiaId,
          precioVenta: dto.precioVenta,
          precioCosto: dto.costoBase,
          requiereInventario: dto.requiereInventario,
          permiteAsignacion: dto.permiteAsignacion,
          requiereFondeo: dto.requiereFondeo,
          activo: dto.activo,
        },
      });
      if (condiciones) await this.versionar(tx, id, condiciones, usuario);
      const final = await this.leer(tx, id);
      const { ganancia } = final;
      if (ganancia) {
        const motivo = motivoModeloInvalido(
          {
            modeloFinanciero: ganancia.modelo,
            valorGanancia: new Decimal(ganancia.valor),
            valorComisionPlataforma:
              ganancia.comisionPlataforma && new Decimal(ganancia.comisionPlataforma.valor),
          },
          final,
        );
        if (motivo) throw new BadRequestException(motivo);
      }
      if (final.permiteAsignacion && !final.ganancia) {
        throw new BadRequestException(
          'Define cuánto gana el asociado antes de permitir la asignación.',
        );
      }
      const modelos = await this.nombresDeModelos(tx);
      const cambios = describirCambios([
        ['Nombre', antes.nombre, final.nombre],
        ['Descripción', antes.descripcion, final.descripcion],
        ['Categoría', antes.categoria.nombre, final.categoria.nombre],
        ['Precio', antes.precioVenta, final.precioVenta],
        ['Costo', antes.costoBase, final.costoBase],
        [
          'Ganancia',
          textoCondiciones(antes.ganancia, modelos),
          textoCondiciones(ganancia, modelos),
        ],
        ['Requiere inventario', antes.requiereInventario, final.requiereInventario],
        ['Permite asignación', antes.permiteAsignacion, final.permiteAsignacion],
        ['Requiere fondeo', antes.requiereFondeo, final.requiereFondeo],
        ['Activo', antes.activo, final.activo],
      ]);
      if (cambios) {
        await auditar(tx, usuario, {
          accion: 'CENTRO_PRODUCTO',
          detalle: `Producto ${antes.nombre} · ${cambios}`,
        });
      }
      return final;
    });
  }

  /** Todas las condiciones que ha tenido el producto, la vigente primero. */
  async historial(id: string): Promise<VersionGananciaDto[]> {
    await this.leer(this.prisma, id);
    const filas = await this.prisma.reglaComision.findMany({
      where: { productoId: id },
      orderBy: { version: 'desc' },
    });
    return filas.map((r) => ({
      ...CatalogoAsociadosService.condicionesADto(r),
      version: r.version,
      vigenteDesde: r.vigenteDesde.toISOString(),
      vigenteHasta: r.vigenteHasta?.toISOString() ?? null,
      creadoPor: r.creadoPorNombre,
    }));
  }

  /** Cuanto ganaria (o le quedaria de su venta) con estas condiciones. No guarda nada. */
  async simular(dto: SimularGananciaDto): Promise<{ ganancia: number }> {
    const condiciones = await this.exigirCondiciones(dto.ganancia);
    const importe = new Decimal(dto.importe);
    // En una venta suya no se le paga nada: se queda con ella menos la comision.
    const neto = modeloDe(condiciones.modeloFinanciero).vendeLoSuyo
      ? importe.minus(calcularComision(condiciones, { importe, unidades: dto.unidades }))
      : calcularGanancia(condiciones, {
          importe,
          precioVenta: new Decimal(dto.precioVenta ?? 0),
          costoBase: new Decimal(dto.costoBase ?? 0),
          unidades: dto.unidades,
        });
    return { ganancia: neto.toNumber() };
  }

  // ----------------------------------------------------------------
  // Internos
  // ----------------------------------------------------------------

  /**
   * Cierra la version vigente y crea la siguiente, dejando lo mismo en el
   * producto. Bloquea la fila del producto: dos administradores guardando a la
   * vez se forman, y no salen dos versiones con el mismo numero.
   */
  private async versionar(
    tx: Prisma.TransactionClient,
    productoId: string,
    nuevas: Condiciones,
    usuario: UsuarioAutenticado,
  ): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "productos" WHERE "id" = ${productoId} FOR UPDATE`;
    const vigente = await tx.reglaComision.findFirst({
      where: { productoId, vigenteHasta: null },
    });
    if (vigente && mismasCondiciones(vigente, nuevas)) return;

    const ahora = new Date();
    if (vigente) {
      await tx.reglaComision.update({ where: { id: vigente.id }, data: { vigenteHasta: ahora } });
    }
    await tx.reglaComision.create({
      data: {
        productoId,
        version: (vigente?.version ?? 0) + 1,
        ...nuevas,
        vigenteDesde: ahora,
        creadoPorId: usuario.sub,
        creadoPorNombre: usuario.nombre,
      },
    });
    await tx.producto.update({ where: { id: productoId }, data: nuevas });
  }

  /** Las condiciones como se guardan, o 400 con el motivo. */
  private async exigirCondiciones(dto: GananciaDto): Promise<Condiciones> {
    const condiciones: Condiciones = {
      tipoGanancia: dto.tipo,
      valorGanancia: new Decimal(dto.valor),
      baseCalculo: dto.tipo === TipoGanancia.PORCENTAJE ? (dto.base ?? null) : null,
      unidadCalculo: dto.unidad,
      modeloFinanciero: dto.modelo,
      tipoComisionPlataforma: dto.comisionPlataforma?.tipo ?? null,
      valorComisionPlataforma: dto.comisionPlataforma
        ? new Decimal(dto.comisionPlataforma.valor)
        : null,
    };
    const motivo = motivoCondicionesInvalidas(condiciones);
    if (motivo) throw new BadRequestException(motivo);
    const modelo = await this.prisma.reglaFinanciera.findUnique({ where: { clave: dto.modelo } });
    if (!modelo?.activa) throw new BadRequestException('Ese modelo financiero no existe.');
    return condiciones;
  }

  /** La familia de la que cuelgan los productos de una categoria de servicio. */
  private async familiaDeServicio(clave: string) {
    const categoria = await this.prisma.categoriaPlataforma.findUnique({
      where: { clave },
      include: { familias: { select: { id: true }, orderBy: { creadoEn: 'asc' }, take: 1 } },
    });
    if (!categoria || categoria.familias.length === 0) {
      throw new BadRequestException('Esa categoría no existe.');
    }
    if (categoria.enTienda) {
      throw new BadRequestException(
        `Los productos de ${categoria.nombre} se dan de alta en Productos.`,
      );
    }
    return { categoria, familiaId: categoria.familias[0].id };
  }

  private async leer(
    db: Prisma.TransactionClient | PrismaService,
    id: string,
  ): Promise<ProductoAsociadosDto> {
    const producto = await db.producto.findFirst({
      where: { id, eliminadoEn: null },
      include: CON_CATEGORIA,
    });
    if (!producto) throw new NotFoundException('Producto no encontrado');
    return CatalogoAsociadosService.aDto(producto);
  }

  private static condicionesADto(c: Condiciones): CondicionesDto {
    return {
      tipo: c.tipoGanancia,
      valor: c.valorGanancia.toNumber(),
      base: c.baseCalculo,
      unidad: c.unidadCalculo,
      modelo: c.modeloFinanciero,
      comisionPlataforma:
        c.tipoComisionPlataforma && c.valorComisionPlataforma
          ? { tipo: c.tipoComisionPlataforma, valor: c.valorComisionPlataforma.toNumber() }
          : null,
    };
  }

  /** La ganancia vigente de un producto; null si no se ha configurado. */
  static gananciaDe(p: Producto): CondicionesDto | null {
    // El CHECK `productos_ganancia_check` garantiza los cuatro o ninguno.
    if (!p.tipoGanancia || !p.valorGanancia || !p.unidadCalculo || !p.modeloFinanciero) return null;
    return CatalogoAsociadosService.condicionesADto({
      tipoGanancia: p.tipoGanancia,
      valorGanancia: p.valorGanancia,
      baseCalculo: p.baseCalculo,
      unidadCalculo: p.unidadCalculo,
      modeloFinanciero: p.modeloFinanciero,
      tipoComisionPlataforma: p.tipoComisionPlataforma,
      valorComisionPlataforma: p.valorComisionPlataforma,
    });
  }

  private static aDto(p: ProductoConCategoria): ProductoAsociadosDto {
    return {
      id: p.id,
      nombre: p.nombre,
      descripcion: p.descripcion,
      categoria: { clave: p.categoria.plataforma.clave, nombre: p.categoria.plataforma.nombre },
      familia: p.categoria.nombre,
      enTienda: p.categoria.plataforma.enTienda,
      precioVenta: p.precioVenta.toNumber(),
      costoBase: p.precioCosto.toNumber(),
      ganancia: CatalogoAsociadosService.gananciaDe(p),
      requiereInventario: p.requiereInventario,
      permiteAsignacion: p.permiteAsignacion,
      requiereFondeo: p.requiereFondeo,
      activo: p.activo,
    };
  }
}
