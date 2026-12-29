import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EstadoAsociado,
  EstadoAutorizacion,
  EstadoCobertura,
  EstadoCuentaAsociado,
  Prisma,
  ZonaCobertura,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { AsociadosService, PerfilAsociadoDto } from './asociados.service';
import { auditar, describirCambios } from './auditoria';
import { Punto } from './cobertura';
import { puedePasarA } from './estados';
import {
  AltaAsociadoDto,
  CambiarEstadoDto,
  ReglasAsociadosDto,
  ResolverDto,
  ZonaDto,
} from './dto/asociados.dto';

export interface ResumenAsociadoDto {
  id: string;
  nombreCompleto: string | null;
  nombreProveedor: string | null;
  telefono: string;
  estado: EstadoAsociado;
  /** Productos que ofrece hoy: activos y autorizados. */
  productos: number;
  /** Lo que espera al administrador: productos, categorias y cobertura. */
  porAutorizar: number;
  /** Positivo: la plataforma le debe. Negativo: el le debe. */
  saldo: number;
  estadoCuenta: EstadoCuentaAsociado;
  fechaRegistro: string;
}

export interface ZonaPanelDto {
  id: string;
  nombre: string;
  poligono: Punto[];
  activa: boolean;
}

/** Supervision de asociados desde el panel (spec 05, 14.1). */
@Injectable()
export class AdminAsociadosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly asociados: AsociadosService,
  ) {}

  async listar(): Promise<ResumenAsociadoDto[]> {
    const pendiente = { estado: EstadoAutorizacion.PENDIENTE, activo: true };
    const filas = await this.prisma.asociado.findMany({
      orderBy: { fechaRegistro: 'desc' },
      include: {
        productos: { where: { activo: true }, select: { estado: true } },
        cuenta: { select: { saldoActual: true, estadoCuenta: true } },
        _count: {
          select: {
            categorias: { where: pendiente },
            coberturas: { where: { estado: EstadoCobertura.PENDIENTE } },
          },
        },
      },
    });
    return filas.map((a) => ({
      id: a.id,
      nombreCompleto: a.nombreCompleto,
      nombreProveedor: a.nombreProveedor,
      telefono: a.telefono,
      estado: a.estado,
      productos: a.productos.filter((p) => p.estado === EstadoAutorizacion.AUTORIZADO).length,
      porAutorizar:
        a.productos.filter((p) => p.estado === EstadoAutorizacion.PENDIENTE).length +
        a._count.categorias +
        a._count.coberturas,
      saldo: a.cuenta?.saldoActual.toNumber() ?? 0,
      estadoCuenta: a.cuenta?.estadoCuenta ?? EstadoCuentaAsociado.NORMAL,
      fechaRegistro: a.fechaRegistro.toISOString(),
    }));
  }

  async crear(dto: AltaAsociadoDto, actor: UsuarioAutenticado): Promise<PerfilAsociadoDto> {
    const telefono = AsociadosService.telefonoLocal(dto.telefono);
    let id: string;
    try {
      ({ id } = await this.prisma.asociado.create({ data: { telefono }, select: { id: true } }));
    } catch (fallo) {
      if (fallo instanceof Prisma.PrismaClientKnownRequestError && fallo.code === 'P2002') {
        throw new ConflictException({
          statusCode: 409,
          code: 'ASOCIADO_DUPLICADO',
          message: 'Ya hay un asociado con ese WhatsApp.',
        });
      }
      throw fallo;
    }
    return this.asociados.guardarDatos(id, dto, actor);
  }

  /**
   * Autoriza, devuelve, suspende o reactiva. Autorizar una solicitud aprueba
   * con ella lo que traia pendiente; lo que se rechazo antes, rechazado sigue.
   */
  cambiarEstado(
    id: string,
    dto: CambiarEstadoDto,
    actor: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    if (dto.estado !== EstadoAsociado.ACTIVO && !dto.motivo) {
      throw new BadRequestException('Escribe el motivo: lo va a leer el asociado.');
    }
    return this.asociados.cambiar(id, actor, 'ESTADO', async (tx, asociado) => {
      if (!puedePasarA(asociado.estado, dto.estado)) {
        throw new ConflictException(
          `Un asociado ${asociado.estado.toLowerCase()} no puede pasar a ${dto.estado.toLowerCase()}.`,
        );
      }
      const ahora = new Date();
      if (asociado.estado === EstadoAsociado.PENDIENTE && dto.estado === EstadoAsociado.ACTIVO) {
        const { faltantes } = await this.asociados.leerPerfil(tx, id);
        if (faltantes.length > 0) {
          throw new BadRequestException(`Le falta: ${faltantes.join(', ')}.`);
        }
        const pendientes = { asociadoId: id, estado: EstadoAutorizacion.PENDIENTE };
        const autorizado = { estado: EstadoAutorizacion.AUTORIZADO, fechaAutorizacion: ahora };
        await tx.asociadoCategoria.updateMany({ where: pendientes, data: autorizado });
        await tx.asociadoProducto.updateMany({ where: pendientes, data: autorizado });
        const cobertura = await tx.coberturaAsociado.findFirst({
          where: { asociadoId: id, estado: EstadoCobertura.PENDIENTE },
        });
        if (cobertura) {
          await this.asociados.autorizarCobertura(tx, id, cobertura.id, actor);
        }
      }
      await tx.asociado.update({
        where: { id },
        data: {
          estado: dto.estado,
          motivoEstado: dto.estado === EstadoAsociado.ACTIVO ? null : dto.motivo,
          ...(dto.estado === EstadoAsociado.ACTIVO &&
            !asociado.autorizadoEn && { autorizadoEn: ahora }),
        },
      });
      if (dto.estado === EstadoAsociado.SUSPENDIDO) return `Suspendido: ${dto.motivo}`;
      if (dto.estado === EstadoAsociado.RECHAZADO) return `Solicitud devuelta: ${dto.motivo}`;
      return asociado.estado === EstadoAsociado.SUSPENDIDO ? 'Reactivado' : 'Solicitud autorizada';
    });
  }

  resolverProducto(
    id: string,
    productoId: string,
    dto: ResolverDto,
    actor: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.asociados.cambiar(id, actor, 'AUTORIZACION', async (tx) => {
      const fila = await tx.asociadoProducto.findUnique({
        where: { asociadoId_productoId: { asociadoId: id, productoId } },
        include: {
          producto: { select: { nombre: true, categoria: { select: { plataformaClave: true } } } },
        },
      });
      if (!fila) throw new NotFoundException('El asociado no eligió ese producto.');
      const autoriza = dto.estado === EstadoAutorizacion.AUTORIZADO;
      const data = { estado: dto.estado, fechaAutorizacion: autoriza ? new Date() : null };
      await tx.asociadoProducto.update({ where: { id: fila.id }, data });
      // Autorizar un producto en una categoria que aun espera no serviria de
      // nada. Una rechazada a proposito no se toca.
      if (autoriza) {
        await tx.asociadoCategoria.updateMany({
          where: {
            asociadoId: id,
            plataformaClave: fila.producto.categoria.plataformaClave,
            estado: EstadoAutorizacion.PENDIENTE,
          },
          data,
        });
      }
      return `${fila.producto.nombre}: ${dto.estado.toLowerCase()}`;
    });
  }

  resolverCategoria(
    id: string,
    clave: string,
    dto: ResolverDto,
    actor: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.asociados.cambiar(id, actor, 'AUTORIZACION', async (tx) => {
      const { count } = await tx.asociadoCategoria.updateMany({
        where: { asociadoId: id, plataformaClave: clave },
        data: {
          estado: dto.estado,
          fechaAutorizacion: dto.estado === EstadoAutorizacion.AUTORIZADO ? new Date() : null,
        },
      });
      if (count === 0) throw new NotFoundException('El asociado no participa en esa categoría.');
      return `Categoría ${clave}: ${dto.estado.toLowerCase()}`;
    });
  }

  resolverCobertura(
    id: string,
    coberturaId: string,
    dto: ResolverDto,
    actor: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    if (dto.estado === EstadoAutorizacion.RECHAZADO && !dto.motivo) {
      throw new BadRequestException('Escribe el motivo: lo va a leer el asociado.');
    }
    return this.asociados.cambiar(id, actor, 'AUTORIZACION', async (tx) => {
      // Si el asociado la cambio mientras se revisaba, esta ya no esta pendiente.
      const cobertura = await tx.coberturaAsociado.findFirst({
        where: { id: coberturaId, asociadoId: id, estado: EstadoCobertura.PENDIENTE },
      });
      if (!cobertura) throw new ConflictException('Esa cobertura cambió. Vuelve a abrirla.');
      if (dto.estado === EstadoAutorizacion.AUTORIZADO) {
        await this.asociados.autorizarCobertura(tx, id, coberturaId, actor);
        return 'Cobertura autorizada';
      }
      await tx.coberturaAsociado.update({
        where: { id: coberturaId },
        data: {
          estado: EstadoCobertura.RECHAZADA,
          motivo: dto.motivo,
          resueltoEn: new Date(),
          resueltoPorNombre: actor.nombre,
        },
      });
      return `Cobertura rechazada: ${dto.motivo}`;
    });
  }

  /** Quien ofrece un producto (spec 05, 4.3). */
  async queOfrecen(productoId: string): Promise<
    {
      id: string;
      nombre: string;
      telefono: string;
      activo: boolean;
      estado: EstadoAutorizacion;
    }[]
  > {
    const filas = await this.prisma.asociadoProducto.findMany({
      where: { productoId },
      include: { asociado: true },
      orderBy: { fechaSeleccion: 'asc' },
    });
    return filas.map((f) => ({
      id: f.asociadoId,
      nombre: f.asociado.nombreProveedor ?? f.asociado.nombreCompleto ?? f.asociado.telefono,
      telefono: f.asociado.telefono,
      activo: f.activo && f.asociado.estado === EstadoAsociado.ACTIVO,
      estado: f.estado,
    }));
  }

  // ----------------------------------------------------------------
  // Zonas y reglas
  // ----------------------------------------------------------------

  private static zonaADto(z: ZonaCobertura): ZonaPanelDto {
    return {
      id: z.id,
      nombre: z.nombre,
      poligono: z.poligono as unknown as Punto[],
      activa: z.activa,
    };
  }

  async zonas(): Promise<ZonaPanelDto[]> {
    const filas = await this.prisma.zonaCobertura.findMany({ orderBy: { nombre: 'asc' } });
    return filas.map((z) => AdminAsociadosService.zonaADto(z));
  }

  async crearZona(dto: ZonaDto, actor: UsuarioAutenticado): Promise<ZonaPanelDto> {
    try {
      const zona = await this.prisma.$transaction(async (tx) => {
        const nueva = await tx.zonaCobertura.create({
          data: {
            nombre: dto.nombre,
            poligono: dto.puntos.map((p) => ({ lat: p.lat, lng: p.lng })),
          },
        });
        await auditar(tx, actor, {
          accion: 'CENTRO_ZONA',
          detalle: `Zona nueva: ${nueva.nombre}`,
        });
        return nueva;
      });
      return AdminAsociadosService.zonaADto(zona);
    } catch (fallo) {
      if (fallo instanceof Prisma.PrismaClientKnownRequestError && fallo.code === 'P2002') {
        throw new ConflictException('Ya hay una zona con ese nombre.');
      }
      throw fallo;
    }
  }

  /**
   * Una zona no se redibuja: moveria la cobertura ya autorizada de quien la
   * eligio. Se apaga y se crea otra.
   */
  async activarZona(
    id: string,
    activa: boolean,
    actor: UsuarioAutenticado,
  ): Promise<ZonaPanelDto[]> {
    await this.prisma.$transaction(async (tx) => {
      const zona = await tx.zonaCobertura.findUnique({ where: { id } });
      if (!zona) throw new NotFoundException('Zona no encontrada');
      // Con la condicion en el UPDATE, dos toques dejan un solo renglon.
      const { count } = await tx.zonaCobertura.updateMany({
        where: { id, activa: !activa },
        data: { activa },
      });
      if (count === 0) return;
      await auditar(tx, actor, {
        accion: 'CENTRO_ZONA',
        detalle: `Zona ${zona.nombre}: ${activa ? 'activada' : 'desactivada'}`,
      });
    });
    return this.zonas();
  }

  async reglas(db: Prisma.TransactionClient = this.prisma): Promise<ReglasAsociadosDto> {
    const c = await db.configuracionNegocio.findUnique({ where: { id: 1 } });
    return {
      autorizarProductos: c?.asociadosAutorizarProductos ?? true,
      autorizarCobertura: c?.asociadosAutorizarCobertura ?? true,
      minutosAceptar: c?.asociadosMinutosAceptar ?? 60,
    };
  }

  async guardarReglas(
    dto: ReglasAsociadosDto,
    actor: UsuarioAutenticado,
  ): Promise<ReglasAsociadosDto> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "configuracion_negocio" WHERE "id" = 1 FOR UPDATE`;
      const antes = await this.reglas(tx);
      await tx.configuracionNegocio.update({
        where: { id: 1 },
        data: {
          asociadosAutorizarProductos: dto.autorizarProductos,
          asociadosAutorizarCobertura: dto.autorizarCobertura,
          asociadosMinutosAceptar: dto.minutosAceptar,
        },
      });
      const detalle = describirCambios([
        ['Autorizar productos', antes.autorizarProductos, dto.autorizarProductos],
        ['Autorizar cobertura', antes.autorizarCobertura, dto.autorizarCobertura],
        ['Minutos para aceptar', antes.minutosAceptar, dto.minutosAceptar],
      ]);
      if (detalle) await auditar(tx, actor, { accion: 'CENTRO_REGLAS', detalle });
      return this.reglas(tx);
    });
  }
}
