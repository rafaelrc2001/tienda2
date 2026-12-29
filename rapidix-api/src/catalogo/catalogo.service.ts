import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Producto, RolProducto, SubgrupoAlimento, TasaIva } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogoSatService } from '../facturacion/catalogo-sat.service';
import { TiendasService } from '../tiendas/tiendas.service';
import { MotorAsignacionService } from '../asociados/motor-asignacion.service';
import { CamposAlimento, camposAlimento } from './alimentos';
import { CategoriasService } from './categorias.service';
import { EN_CATALOGO, EN_VENTA } from './filtros';
import { escalonesAColumnas, escalonesDe, validarEscalones } from './precios';
import {
  ActualizarProductoDto,
  BuscarProductosDto,
  CrearProductoDto,
  MarcarAgotadoDto,
} from './dto/producto.dto';

/** Producto tal como sale por la API: los Decimal viajan como numero. */
export interface ProductoDto {
  id: string;
  nombre: string;
  categoria: string;
  unidad: string;
  precioCosto: number;
  precioVenta: number;
  imagenUrl: string | null;
  agotado: boolean;
  /** Papel dentro de su familia. Desempata el orden de la Tienda (HU-01). */
  rol: RolProducto;
  /** Existencia fisica en bodega. La mueve Inventario, no esta pantalla. */
  inventario: number;
  /** Lo liberado para venta: es el saldo del que descuenta un pedido. */
  aptInventario: number;
  /**
   * Listas de precio por volumen, sin la del precio de venta (HU-08). Vacio =
   * sin precio escalonado. La Tienda saca de aqui los botones "Lleva mas,
   * paga menos"; el precio de cada linea lo calcula el carrito.
   */
  escalones: { piso: number; precio: number }[];
  /** Si suma a la base del cashback (HU-12). */
  aplicaCashback: boolean;
  /**
   * IVA con el que se factura; el precio de venta ya lo incluye. Null = sin
   * configurar: sus pedidos no se facturan hasta que se elija.
   */
  tasaIva: TasaIva | null;
  /** c_ClaveProdServ del SAT. `null` = sin clasificar (la factura usa la generica). */
  claveProdServ: string | null;
  /** c_ClaveUnidad del SAT. `null` = se deduce de `unidad`. */
  claveUnidad: string | null;
  /** Texto breve del platillo. Null fuera de Alimentos Preparados. */
  descripcion: string | null;
  /** Pestana de Alimentos Preparados donde sale. Null en las demas categorias. */
  subgrupo: SubgrupoAlimento | null;
  /** Minutos que tarda el platillo; recorta los horarios de hoy. Null = sin tiempo. */
  tiempoPreparacion: number | null;
  /** WhatsApp del proveedor del platillo (digitos con lada). Null = sin proveedor. */
  proveedorWhatsapp: string | null;
}

export interface CategoriaConProductos {
  categoria: string;
  productos: ProductoDto[];
}

/**
 * La categoria vive en su propia tabla, pero hacia fuera sigue viajando como
 * el nombre suelto que espera la Tienda: quien consume la API no tiene por que
 * enterarse de que por dentro es una relacion.
 */
type ProductoConCategoria = Producto & { categoria: { nombre: string } };

@Injectable()
export class CatalogoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly categorias: CategoriasService,
    private readonly catalogoSat: CatalogoSatService,
    private readonly tiendas: TiendasService,
    private readonly asignacion: MotorAsignacionService,
  ) {}

  /**
   * Lo que bodega no tiene pero un asociado si, se puede pedir a domicilio: el
   * tope es el mayor de los dos, porque el pedido lo surte uno solo. Agotado con
   * piezas en piso lo apago alguien a mano y se respeta.
   */
  static conAsociados(
    producto: Pick<ProductoDto, 'agotado' | 'aptInventario'>,
    piezas: number | undefined,
  ): void {
    if (!piezas || (producto.agotado && producto.aptInventario > 0)) return;
    producto.agotado = false;
    producto.aptInventario = Math.max(producto.aptInventario, piezas);
  }

  /**
   * Los precios se guardan como Decimal para que las sumas del pedido no
   * arrastren error de coma flotante. Hacia fuera viajan como numero: el
   * calculo del total lo hace siempre el backend (paso 19), nunca el cliente.
   */
  static aDto(p: ProductoConCategoria): ProductoDto {
    return {
      id: p.id,
      nombre: p.nombre,
      categoria: p.categoria.nombre,
      unidad: p.unidad,
      precioCosto: p.precioCosto.toNumber(),
      precioVenta: p.precioVenta.toNumber(),
      imagenUrl: p.imagenUrl,
      agotado: p.agotado,
      rol: p.rol,
      inventario: p.inventario,
      aptInventario: p.aptInventario,
      escalones: escalonesDe(p).map((e) => ({ piso: e.piso, precio: e.precio.toNumber() })),
      aplicaCashback: p.aplicaCashback,
      tasaIva: p.tasaIva,
      claveProdServ: p.claveProdServ,
      claveUnidad: p.claveUnidad,
      descripcion: p.descripcion,
      subgrupo: p.subgrupo,
      tiempoPreparacion: p.tiempoPreparacion,
      proveedorWhatsapp: p.proveedorWhatsapp,
    };
  }

  /** La escalera de precios tiene que subir en piezas y bajar en precio. */
  private static exigirEscalones(
    precioVenta: number,
    escalones: { piso: number; precio: number }[],
  ): void {
    const motivo = validarEscalones(precioVenta, escalones);
    if (motivo) throw new BadRequestException(motivo);
  }

  /** Los campos de platillo como deben quedar, o 400 (sin subgrupo, WhatsApp no marcable). */
  private static exigirAlimento(
    categoria: string,
    campos: Partial<CamposAlimento>,
  ): CamposAlimento {
    const r = camposAlimento(categoria, campos);
    if ('motivo' in r) throw new BadRequestException(r.motivo);
    return r;
  }

  /**
   * Las claves del SAT que llegaron, ya comprobadas contra el catalogo y como
   * se guardan: `null` para quitarla y fuera del objeto la que no llego.
   */
  private clavesSat(dto: { claveProdServ?: string; claveUnidad?: string }): {
    claveProdServ?: string | null;
    claveUnidad?: string | null;
  } {
    const claves: { claveProdServ?: string | null; claveUnidad?: string | null } = {};
    if (dto.claveProdServ !== undefined) {
      const r = this.catalogoSat.validarClaveProdServ(dto.claveProdServ);
      if ('motivo' in r) throw new BadRequestException(r.motivo);
      claves.claveProdServ = r.clave;
    }
    if (dto.claveUnidad !== undefined) {
      const r = this.catalogoSat.validarClaveUnidad(dto.claveUnidad);
      if ('motivo' in r) throw new BadRequestException(r.motivo);
      claves.claveUnidad = r.clave;
    }
    return claves;
  }

  /**
   * Catalogo agrupado por categoria, como lo pinta la Tienda (Word 4.3). El
   * panel pide tambien los inactivos.
   */
  async listarAgrupado(
    filtros: BuscarProductosDto,
    conInactivos = false,
  ): Promise<CategoriaConProductos[]> {
    const where: Prisma.ProductoWhereInput = { ...(conInactivos ? EN_CATALOGO : EN_VENTA) };
    if (filtros.q?.trim()) {
      where.nombre = { contains: filtros.q.trim(), mode: 'insensitive' };
    }
    if (filtros.categoria?.trim()) {
      where.categoria = {
        ...EN_CATALOGO.categoria,
        nombre: { equals: filtros.categoria.trim(), mode: 'insensitive' },
      };
    }

    const productos = await this.prisma.producto.findMany({
      where,
      include: { categoria: { select: { nombre: true } } },
      orderBy: [{ categoria: { nombre: 'asc' } }, { nombre: 'asc' }],
    });
    // El panel ve la bodega tal cual; quien compra, lo que se puede vender.
    const deAsociados = conInactivos ? null : await this.asignacion.publicables();

    const grupos = new Map<string, ProductoDto[]>();
    for (const producto of productos) {
      const lista = grupos.get(producto.categoria.nombre) ?? [];
      const dto = CatalogoService.aDto(producto);
      if (deAsociados) CatalogoService.conAsociados(dto, deAsociados.get(producto.id));
      lista.push(dto);
      grupos.set(producto.categoria.nombre, lista);
    }

    return [...grupos.entries()].map(([categoria, items]) => ({ categoria, productos: items }));
  }

  /**
   * Catalogo de categorias (Word 4.9.3). Sale de su tabla, no de los productos:
   * una categoria que se quedo sin productos sigue existiendo y sigue siendo
   * elegible en una campania.
   */
  listarCategorias(): Promise<string[]> {
    return this.categorias.listarNombres();
  }

  /** Un producto eliminado responde como si no existiera: no se edita ni se vuelve a borrar. */
  async obtener(id: string): Promise<ProductoDto> {
    const producto = await this.prisma.producto.findFirst({
      where: { id, ...EN_CATALOGO },
      include: { categoria: { select: { nombre: true } } },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado');
    return CatalogoService.aDto(producto);
  }

  /**
   * Alta manual (Word 6.6). La categoria se escribe como texto y el catalogo la
   * absorbe: si ya existe se reutiliza, y si no, queda dada de alta para la
   * siguiente vez y para las campanias de cupones.
   */
  async crear(dto: CrearProductoDto): Promise<ProductoDto> {
    const escalones = dto.escalones ?? [];
    CatalogoService.exigirEscalones(dto.precioVenta, escalones);
    const clavesSat = this.clavesSat(dto);
    const alimento = CatalogoService.exigirAlimento(dto.categoria, dto);

    const categoriaId = await this.categorias.resolver(dto.categoria);
    const producto = await this.prisma.producto.create({
      data: {
        nombre: dto.nombre.trim(),
        categoriaId,
        unidad: dto.unidad?.trim() || 'pza',
        precioCosto: dto.precioCosto ?? 0,
        precioVenta: dto.precioVenta,
        ...escalonesAColumnas(escalones),
        imagenUrl: dto.imagenUrl?.trim() || null,
        agotado: dto.agotado ?? false,
        ...(dto.rol !== undefined && { rol: dto.rol }),
        ...(dto.aplicaCashback !== undefined && { aplicaCashback: dto.aplicaCashback }),
        ...(dto.tasaIva !== undefined && { tasaIva: dto.tasaIva }),
        ...clavesSat,
        ...alimento,
      },
      include: { categoria: { select: { nombre: true } } },
    });
    return CatalogoService.aDto(producto);
  }

  async actualizar(id: string, dto: ActualizarProductoDto): Promise<ProductoDto> {
    const actual = await this.obtener(id);

    // La escalera se valida con el precio de venta que va a quedar, no solo
    // con el que llega: bajar el precio de venta por debajo de la lista 2 la
    // rompe igual aunque las listas no se toquen.
    if (dto.precioVenta !== undefined || dto.escalones !== undefined) {
      CatalogoService.exigirEscalones(
        dto.precioVenta ?? actual.precioVenta,
        dto.escalones ?? actual.escalones,
      );
    }

    const clavesSat = this.clavesSat(dto);

    // Se decide con la categoria que va a quedar: sacar un platillo de
    // Alimentos Preparados le quita sus campos aunque no lleguen. Un PATCH
    // que no toca nada de esto no se rechaza por un subgrupo que ya faltaba.
    const tocaAlimento =
      dto.categoria !== undefined ||
      dto.descripcion !== undefined ||
      dto.subgrupo !== undefined ||
      dto.tiempoPreparacion !== undefined ||
      dto.proveedorWhatsapp !== undefined;
    const alimento = tocaAlimento
      ? CatalogoService.exigirAlimento(dto.categoria ?? actual.categoria, {
          descripcion: dto.descripcion ?? actual.descripcion,
          subgrupo: dto.subgrupo ?? actual.subgrupo,
          tiempoPreparacion: dto.tiempoPreparacion ?? actual.tiempoPreparacion,
          proveedorWhatsapp: dto.proveedorWhatsapp ?? actual.proveedorWhatsapp,
        })
      : {};

    const categoriaId =
      dto.categoria !== undefined ? await this.categorias.resolver(dto.categoria) : undefined;
    const producto = await this.prisma.producto.update({
      where: { id },
      data: {
        ...(dto.nombre !== undefined && { nombre: dto.nombre.trim() }),
        ...(categoriaId !== undefined && { categoriaId }),
        ...(dto.unidad !== undefined && { unidad: dto.unidad.trim() }),
        ...(dto.precioCosto !== undefined && { precioCosto: dto.precioCosto }),
        ...(dto.precioVenta !== undefined && { precioVenta: dto.precioVenta }),
        ...(dto.escalones !== undefined && escalonesAColumnas(dto.escalones)),
        // Cadena vacia = quitar la foto; se guarda null y la Tienda deja el recuadro vacio.
        ...(dto.imagenUrl !== undefined && { imagenUrl: dto.imagenUrl.trim() || null }),
        ...(dto.rol !== undefined && { rol: dto.rol }),
        ...(dto.aplicaCashback !== undefined && { aplicaCashback: dto.aplicaCashback }),
        ...(dto.tasaIva !== undefined && { tasaIva: dto.tasaIva }),
        ...clavesSat,
        ...alimento,
      },
      include: { categoria: { select: { nombre: true } } },
    });
    return CatalogoService.aDto(producto);
  }

  /** Interruptor "Agotado" del catalogo. Efecto inmediato en la Tienda. */
  async marcarAgotado(id: string, dto: MarcarAgotadoDto): Promise<ProductoDto> {
    await this.obtener(id);
    const producto = await this.prisma.producto.update({
      where: { id },
      data: { agotado: dto.agotado },
      include: { categoria: { select: { nombre: true } } },
    });
    return CatalogoService.aDto(producto);
  }

  /**
   * Un producto que ya aparece en pedidos no sale de la tabla: las lineas lo
   * referencian y borrarlo reescribiria el historial. Se marca `eliminadoEn` y
   * desaparece de todas las lecturas vivas. Uno que nunca se vendio no deja
   * rastro que conservar y se borra de verdad.
   */
  async eliminar(id: string): Promise<void> {
    await this.obtener(id);
    const [enPedidos, enAlimentos, reglas] = await Promise.all([
      this.prisma.pedidoItem.count({ where: { productoId: id } }),
      // Un platillo pedido en Alimentos tambien es historia.
      this.prisma.pedidoAlimentosItem.count({ where: { productoId: id } }),
      // Y las condiciones que tuvo para los asociados: no se borran.
      this.prisma.reglaComision.count({ where: { productoId: id } }),
    ]);
    if (enPedidos + enAlimentos + reglas > 0) {
      await this.prisma.producto.update({ where: { id }, data: { eliminadoEn: new Date() } });
      return;
    }
    await this.prisma.producto.delete({ where: { id } });
  }

  /**
   * Boton "Programar" de un producto agotado (Word 6.3): registra la intencion
   * de compra. Solo tiene sentido si el producto esta efectivamente agotado:
   * deshabilitado a mano o, con el control de inventario encendido, sin saldo
   * liberado. Es la misma regla con la que la Tienda pinta la etiqueta.
   *
   * Con `tiendaId` el saldo que se mira es el de esa tienda, igual que en
   * `GET /productos/recomendados`: puede faltar en su anaquel y sobrar en bodega.
   * Ahi solo cuenta lo de la tienda (su saldo y su interruptor, que
   * `disponibles` ya junta): el `agotado` del producto es el de bodega.
   */
  async programar(
    productoId: string,
    clienteId: string,
    tiendaId?: string,
  ): Promise<{ registrado: true }> {
    const producto = await this.prisma.producto.findFirst({
      where: { id: productoId, ...EN_VENTA },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado');
    const tienda = await this.tiendas.activa(tiendaId);
    let agotado: boolean;
    if (tienda) {
      const enTienda = await this.tiendas.disponibles(tienda.id, [productoId]);
      agotado = (enTienda.get(productoId) ?? 0) <= 0;
    } else {
      const config = await this.prisma.configuracionNegocio.findUnique({ where: { id: 1 } });
      agotado =
        (producto.agotado || (config?.controlInventario === true && producto.aptInventario <= 0)) &&
        !(
          producto.aptInventario <= 0 && (await this.asignacion.publicables([productoId])).size > 0
        );
    }
    if (!agotado) {
      throw new BadRequestException('Este producto está disponible: agrégalo al carrito.');
    }
    await this.prisma.solicitudProducto.create({ data: { productoId, clienteId } });
    return { registrado: true };
  }
}
