import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Asociado,
  CoberturaAsociado,
  EstadoAsociado,
  EstadoAutorizacion,
  EstadoCobertura,
  Prisma,
} from '@prisma/client';
import { auditar, describirCambios } from './auditoria';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService, RespuestaSolicitarCodigo, TokenResponse } from '../auth/auth.service';
import { ROL_ASOCIADO, UsuarioAutenticado } from '../auth/jwt-payload';
import { CatalogoAsociadosService, CondicionesDto } from './catalogo-asociados.service';
import { ColoniaCobertura, Punto } from './cobertura';
import { faltantesDeAlta } from './estados';
import {
  CoberturaDto,
  DatosAsociadoDto,
  PagosAsociadoDto,
  UbicacionAsociadoDto,
  VerificarCodigoAsociadoDto,
} from './dto/asociados.dto';

export interface CoberturaGuardadaDto {
  id: string;
  estado: EstadoCobertura;
  radio: { centro: Punto; km: number } | null;
  colonias: ColoniaCobertura[];
  zonas: { id: string; nombre: string; poligono: Punto[] }[];
  poligonos: Punto[][];
  motivo: string | null;
  creadoEn: string;
}

export interface SeleccionCategoriaDto {
  clave: string;
  nombre: string;
  activo: boolean;
  estado: EstadoAutorizacion;
}

export interface SeleccionProductoDto {
  productoId: string;
  nombre: string;
  categoria: string;
  ganancia: CondicionesDto | null;
  activo: boolean;
  estado: EstadoAutorizacion;
}

export interface PerfilAsociadoDto {
  id: string;
  telefono: string;
  estado: EstadoAsociado;
  motivoEstado: string | null;
  nombreCompleto: string | null;
  nombreProveedor: string | null;
  correo: string | null;
  beneficiario: string | null;
  /** Null mientras no haya proveedor de pagos que proteja la tarjeta. */
  tarjetaEnmascarada: string | null;
  ubicacion: {
    lat: number;
    lng: number;
    direccion: string | null;
    referencia: string | null;
    actualizadaEn: string | null;
  } | null;
  /** La que manda hoy, y la que espera autorizacion o se rechazo. */
  cobertura: CoberturaGuardadaDto | null;
  coberturaPropuesta: CoberturaGuardadaDto | null;
  categorias: SeleccionCategoriaDto[];
  productos: SeleccionProductoDto[];
  /** Lo que falta para mandar la solicitud. Vacio = lista. */
  faltantes: string[];
  fechaRegistro: string;
  solicitadoEn: string | null;
  autorizadoEn: string | null;
}

export interface CategoriaOfertaDto {
  clave: string;
  nombre: string;
  activo: boolean;
  estado: EstadoAutorizacion | null;
  productos: {
    id: string;
    nombre: string;
    descripcion: string | null;
    familia: string;
    ganancia: CondicionesDto;
    activo: boolean;
    estado: EstadoAutorizacion | null;
  }[];
}

type Tx = Prisma.TransactionClient;

/** Productos que se pueden ofrecer: activos, con ganancia y en categoria activa. */
const OFRECIBLE = {
  eliminadoEn: null,
  activo: true,
  tipoGanancia: { not: null },
  categoria: { plataforma: { activa: true } },
} satisfies Prisma.ProductoWhereInput;

/**
 * El asociado: su acceso, sus datos, su zona y lo que ofrece (spec 05, 3 y 5).
 *
 * El panel usa estos mismos metodos para editarlo; lo que cambia es el actor,
 * que decide si se respeta el candado de «en revision» y queda en la auditoria.
 */
@Injectable()
export class AsociadosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  // ----------------------------------------------------------------
  // Acceso
  // ----------------------------------------------------------------

  /** A 10 digitos: con o sin lada, una persona es un solo asociado. */
  static telefonoLocal(telefono: string): string {
    const d = telefono.replace(/\D/g, '');
    if (d.length === 10) return d;
    if ((d.length === 12 && d.startsWith('52')) || (d.length === 13 && d.startsWith('521'))) {
      return d.slice(-10);
    }
    throw new BadRequestException('Escribe tu número de WhatsApp a 10 dígitos');
  }

  solicitarCodigo(telefono: string): Promise<RespuestaSolicitarCodigo> {
    return this.auth.solicitarCodigo({ telefono: AsociadosService.telefonoLocal(telefono) });
  }

  /** Entra o, si es la primera vez, abre su registro en BORRADOR. */
  async verificarCodigo(
    dto: VerificarCodigoAsociadoDto,
  ): Promise<TokenResponse & { esNuevo: boolean }> {
    const telefono = AsociadosService.telefonoLocal(dto.telefono);
    await this.auth.consumirCodigo(telefono, dto.codigo);
    const previo = await this.prisma.asociado.findUnique({ where: { telefono } });
    const asociado =
      previo ??
      (await this.prisma.asociado.upsert({
        where: { telefono },
        update: {},
        create: { telefono },
      }));
    return {
      ...this.auth.firmarToken({
        sub: asociado.id,
        rol: ROL_ASOCIADO,
        nombre: asociado.nombreCompleto ?? 'Asociado',
      }),
      esNuevo: !previo,
    };
  }

  // ----------------------------------------------------------------
  // Lectura
  // ----------------------------------------------------------------

  perfil(id: string): Promise<PerfilAsociadoDto> {
    return this.leerPerfil(this.prisma, id);
  }

  async leerPerfil(db: Tx | PrismaService, id: string): Promise<PerfilAsociadoDto> {
    const a = await db.asociado.findUnique({
      where: { id },
      include: {
        categorias: {
          include: { plataforma: { select: { nombre: true, orden: true } } },
          orderBy: { plataforma: { orden: 'asc' } },
        },
        productos: {
          include: {
            producto: {
              include: { categoria: { include: { plataforma: { select: { nombre: true } } } } },
            },
          },
          orderBy: { producto: { nombre: 'asc' } },
        },
        coberturas: { orderBy: { creadoEn: 'desc' }, take: 1 },
      },
    });
    if (!a) throw new NotFoundException('Asociado no encontrado');

    const autorizada = await db.coberturaAsociado.findFirst({
      where: { asociadoId: id, estado: EstadoCobertura.AUTORIZADA },
    });
    const ultima = a.coberturas[0] ?? null;
    // Una rechazada solo interesa si es lo ultimo que paso.
    const propuesta =
      ultima?.estado === EstadoCobertura.PENDIENTE || ultima?.estado === EstadoCobertura.RECHAZADA
        ? ultima
        : null;
    const vigentes = a.productos.filter(
      (p) => p.activo && p.estado !== EstadoAutorizacion.RECHAZADO && p.producto.activo,
    );

    return {
      id: a.id,
      telefono: a.telefono,
      estado: a.estado,
      motivoEstado: a.motivoEstado,
      nombreCompleto: a.nombreCompleto,
      nombreProveedor: a.nombreProveedor,
      correo: a.correo,
      beneficiario: a.beneficiario,
      tarjetaEnmascarada: a.tarjetaEnmascarada,
      ubicacion:
        a.lat && a.lng
          ? {
              lat: a.lat.toNumber(),
              lng: a.lng.toNumber(),
              direccion: a.direccion,
              referencia: a.referencia,
              actualizadaEn: a.ubicacionActualizadaEn?.toISOString() ?? null,
            }
          : null,
      cobertura: autorizada && (await this.coberturaADto(db, autorizada)),
      coberturaPropuesta: propuesta && (await this.coberturaADto(db, propuesta)),
      categorias: a.categorias.map((c) => ({
        clave: c.plataformaClave,
        nombre: c.plataforma.nombre,
        activo: c.activo,
        estado: c.estado,
      })),
      productos: a.productos.map((p) => ({
        productoId: p.productoId,
        nombre: p.producto.nombre,
        categoria: p.producto.categoria.plataforma.nombre,
        ganancia: CatalogoAsociadosService.gananciaDe(p.producto),
        activo: p.activo,
        estado: p.estado,
      })),
      faltantes: faltantesDeAlta({
        nombreCompleto: a.nombreCompleto,
        nombreProveedor: a.nombreProveedor,
        direccion: a.direccion,
        tieneUbicacion: a.lat !== null && a.lng !== null,
        beneficiario: a.beneficiario,
        tieneCobertura: !!autorizada || propuesta?.estado === EstadoCobertura.PENDIENTE,
        productos: vigentes.length,
      }),
      fechaRegistro: a.fechaRegistro.toISOString(),
      solicitadoEn: a.solicitadoEn?.toISOString() ?? null,
      autorizadoEn: a.autorizadoEn?.toISOString() ?? null,
    };
  }

  /** Lo que puede ofrecer, por categoria, con cuanto gana y lo que ya eligio. */
  async oferta(id: string): Promise<CategoriaOfertaDto[]> {
    const [plataformas, productos, misCategorias, misProductos] = await Promise.all([
      this.prisma.categoriaPlataforma.findMany({
        where: { activa: true },
        orderBy: [{ orden: 'asc' }, { nombre: 'asc' }],
      }),
      this.prisma.producto.findMany({
        where: OFRECIBLE,
        include: { categoria: { select: { nombre: true, plataformaClave: true } } },
        orderBy: { nombre: 'asc' },
      }),
      this.prisma.asociadoCategoria.findMany({ where: { asociadoId: id } }),
      this.prisma.asociadoProducto.findMany({ where: { asociadoId: id } }),
    ]);
    const porCategoria = new Map(misCategorias.map((c) => [c.plataformaClave, c]));
    const porProducto = new Map(misProductos.map((p) => [p.productoId, p]));

    return plataformas.map((c) => ({
      clave: c.clave,
      nombre: c.nombre,
      activo: porCategoria.get(c.clave)?.activo ?? false,
      estado: porCategoria.get(c.clave)?.estado ?? null,
      productos: productos.flatMap((p) => {
        const ganancia = CatalogoAsociadosService.gananciaDe(p);
        if (p.categoria.plataformaClave !== c.clave || !ganancia) return [];
        const mio = porProducto.get(p.id);
        return [
          {
            id: p.id,
            nombre: p.nombre,
            descripcion: p.descripcion,
            familia: p.categoria.nombre,
            ganancia,
            activo: mio?.activo ?? false,
            estado: mio?.estado ?? null,
          },
        ];
      }),
    }));
  }

  zonasActivas(): Promise<{ id: string; nombre: string; poligono: Prisma.JsonValue }[]> {
    return this.prisma.zonaCobertura.findMany({
      where: { activa: true },
      orderBy: { nombre: 'asc' },
      select: { id: true, nombre: true, poligono: true },
    });
  }

  // ----------------------------------------------------------------
  // Cambios
  // ----------------------------------------------------------------

  guardarDatos(
    id: string,
    dto: DatosAsociadoDto,
    actor: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.cambiar(id, actor, 'DATOS', async (tx, antes) => {
      await tx.asociado.update({
        where: { id },
        data: {
          nombreCompleto: dto.nombreCompleto,
          nombreProveedor: dto.nombreProveedor,
          correo: dto.correo ?? null,
        },
      });
      return describirCambios([
        ['Nombre', antes.nombreCompleto, dto.nombreCompleto],
        ['Negocio', antes.nombreProveedor, dto.nombreProveedor],
        ['Correo', antes.correo, dto.correo],
      ]);
    });
  }

  guardarPagos(
    id: string,
    dto: PagosAsociadoDto,
    actor: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.cambiar(id, actor, 'PAGOS', async (tx, antes) => {
      await tx.asociado.update({ where: { id }, data: { beneficiario: dto.beneficiario } });
      return describirCambios([['Beneficiario', antes.beneficiario, dto.beneficiario]]);
    });
  }

  guardarUbicacion(
    id: string,
    dto: UbicacionAsociadoDto,
    actor: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.cambiar(id, actor, 'UBICACION', async (tx, asociado) => {
      await tx.asociado.update({
        where: { id },
        data: {
          lat: dto.lat,
          lng: dto.lng,
          direccion: dto.direccion,
          referencia: dto.referencia || null,
          ubicacionActualizadaEn: new Date(),
        },
      });
      // Un radio se mide desde el negocio: si se mudo, la cobertura nueva pasa
      // por el mismo camino que cualquier cambio.
      const ultima = await tx.coberturaAsociado.findFirst({
        where: {
          asociadoId: id,
          estado: { in: [EstadoCobertura.PENDIENTE, EstadoCobertura.AUTORIZADA] },
        },
        orderBy: { creadoEn: 'desc' },
      });
      const seMovio =
        ultima?.centroLat?.toNumber() !== dto.lat || ultima?.centroLng?.toNumber() !== dto.lng;
      if (ultima?.radioKm && seMovio) {
        await this.proponerCobertura(tx, asociado, actor, {
          radioKm: ultima.radioKm,
          centroLat: dto.lat,
          centroLng: dto.lng,
          colonias: ultima.colonias as Prisma.InputJsonValue,
          zonaIds: ultima.zonaIds,
          poligonos: ultima.poligonos as Prisma.InputJsonValue,
        });
      }
      return `${dto.direccion} (${dto.lat.toFixed(5)}, ${dto.lng.toFixed(5)})`;
    });
  }

  guardarCobertura(
    id: string,
    dto: CoberturaDto,
    actor: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    const vacia =
      !dto.radioKm && !dto.colonias.length && !dto.zonaIds.length && !dto.poligonos.length;
    if (vacia) {
      throw new BadRequestException('Elige un radio, colonias, zonas o dibuja un área.');
    }
    return this.cambiar(id, actor, 'COBERTURA', async (tx, asociado) => {
      if (dto.radioKm && (!asociado.lat || !asociado.lng)) {
        throw new BadRequestException('Guarda primero la ubicación de tu negocio.');
      }
      const zonaIds = [...new Set(dto.zonaIds)];
      const zonas = await tx.zonaCobertura.count({ where: { id: { in: zonaIds }, activa: true } });
      if (zonas !== zonaIds.length) {
        throw new BadRequestException('Una de las zonas ya no está disponible.');
      }
      await this.proponerCobertura(tx, asociado, actor, {
        radioKm: dto.radioKm ?? null,
        centroLat: dto.radioKm ? asociado.lat : null,
        centroLng: dto.radioKm ? asociado.lng : null,
        colonias: dto.colonias.map((c) => ({ nombre: c.nombre, cp: c.cp ?? null })),
        zonaIds,
        poligonos: dto.poligonos.map((p) => p.puntos.map((v) => ({ lat: v.lat, lng: v.lng }))),
      });
      const partes = [
        dto.radioKm && `radio ${dto.radioKm} km`,
        dto.colonias.length && `colonias: ${dto.colonias.length}`,
        zonaIds.length && `zonas: ${zonaIds.length}`,
        dto.poligonos.length && `áreas: ${dto.poligonos.length}`,
      ];
      return `Cobertura: ${partes.filter(Boolean).join(' · ')}`;
    });
  }

  elegirCategoria(
    id: string,
    clave: string,
    activo: boolean,
    actor: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.cambiar(id, actor, 'CATEGORIA', async (tx, asociado) => {
      const plataforma = await tx.categoriaPlataforma.findUnique({ where: { clave } });
      if (!plataforma || (activo && !plataforma.activa)) {
        throw new NotFoundException('Esa categoría no está disponible.');
      }
      await this.marcarCategoria(tx, asociado, clave, activo);
      return `${plataforma.nombre}: ${activo ? 'activada' : 'desactivada'}`;
    });
  }

  elegirProducto(
    id: string,
    productoId: string,
    activo: boolean,
    actor: UsuarioAutenticado,
  ): Promise<PerfilAsociadoDto> {
    return this.cambiar(id, actor, 'PRODUCTO', async (tx, asociado) => {
      // Para dejar de ofrecerlo no importa si el catalogo ya lo retiro.
      const producto = await tx.producto.findFirst({
        where: activo ? { id: productoId, ...OFRECIBLE } : { id: productoId },
        select: { nombre: true, categoria: { select: { plataformaClave: true } } },
      });
      if (!producto) throw new NotFoundException('Ese producto no está disponible.');

      const llave = { asociadoId_productoId: { asociadoId: id, productoId } };
      const previo = await tx.asociadoProducto.findUnique({ where: llave });
      const autorizacion = await this.autorizacionInicial(tx, asociado, previo?.estado, activo);
      if (previo) {
        await tx.asociadoProducto.update({ where: llave, data: { activo, ...autorizacion } });
      } else if (activo) {
        await tx.asociadoProducto.create({
          data: { asociadoId: id, productoId, ...autorizacion },
        });
      }
      // Ofrecer un producto es participar en su categoria.
      if (activo) {
        await this.marcarCategoria(tx, asociado, producto.categoria.plataformaClave, true);
      }
      return `${producto.nombre}: ${activo ? 'lo ofrece' : 'dejó de ofrecerlo'}`;
    });
  }

  /** «Enviar a autorización»: solo con todo completo. */
  enviar(id: string, actor: UsuarioAutenticado): Promise<PerfilAsociadoDto> {
    return this.cambiar(id, actor, 'SOLICITUD', async (tx, asociado) => {
      if (
        asociado.estado !== EstadoAsociado.BORRADOR &&
        asociado.estado !== EstadoAsociado.RECHAZADO
      ) {
        throw new ConflictException('Tu solicitud ya fue enviada.');
      }
      const { faltantes } = await this.leerPerfil(tx, id);
      if (faltantes.length > 0) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'REGISTRO_INCOMPLETO',
          message: `Te falta: ${faltantes.join(', ')}.`,
        });
      }
      await tx.asociado.update({
        where: { id },
        data: { estado: EstadoAsociado.PENDIENTE, motivoEstado: null, solicitadoEn: new Date() },
      });
      return 'Enviada a autorización';
    });
  }

  // ----------------------------------------------------------------
  // Internos
  // ----------------------------------------------------------------

  /**
   * Todo cambio pasa por aqui: bloquea la fila del asociado, comprueba que se
   * pueda tocar y deja su renglon de auditoria, en una sola transaccion.
   * `hacer` devuelve el detalle que se audita, o null si al final no cambio nada.
   */
  async cambiar(
    id: string,
    actor: UsuarioAutenticado,
    accion: string,
    hacer: (tx: Tx, asociado: Asociado) => Promise<string | null>,
  ): Promise<PerfilAsociadoDto> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "asociados" WHERE "id" = ${id} FOR UPDATE`;
      const asociado = await tx.asociado.findUnique({ where: { id } });
      if (!asociado) throw new NotFoundException('Asociado no encontrado');
      if (actor.rol === ROL_ASOCIADO) AsociadosService.exigirEditable(asociado.estado);

      const detalle = await hacer(tx, asociado);
      if (detalle !== null) await auditar(tx, actor, { asociadoId: id, accion, detalle });
      return this.leerPerfil(tx, id);
    });
  }

  /** En revision no se mueve lo que el administrador esta leyendo. */
  private static exigirEditable(estado: EstadoAsociado): void {
    if (estado === EstadoAsociado.PENDIENTE) {
      throw new ForbiddenException('Tu solicitud está en revisión: espera la respuesta.');
    }
    if (estado === EstadoAsociado.SUSPENDIDO) {
      throw new ForbiddenException('Tu cuenta está suspendida.');
    }
  }

  private async autorizacionInicial(
    tx: Tx,
    asociado: Asociado,
    previo: EstadoAutorizacion | undefined,
    activo: boolean,
  ): Promise<{ estado?: EstadoAutorizacion; fechaAutorizacion?: Date | null }> {
    // Pausar o reanudar lo que ya se resolvio no vuelve a pedir permiso; volver
    // a elegir algo rechazado, si.
    if (!activo || (previo && previo !== EstadoAutorizacion.RECHAZADO)) return {};
    // Con autorizacion automatica, lo rechazado a mano sigue pidiendo permiso.
    if (!previo && asociado.estado === EstadoAsociado.ACTIVO) {
      const config = await tx.configuracionNegocio.findUnique({ where: { id: 1 } });
      if (config?.asociadosAutorizarProductos === false) {
        return { estado: EstadoAutorizacion.AUTORIZADO, fechaAutorizacion: new Date() };
      }
    }
    return { estado: EstadoAutorizacion.PENDIENTE, fechaAutorizacion: null };
  }

  private async marcarCategoria(
    tx: Tx,
    asociado: Asociado,
    clave: string,
    activo: boolean,
  ): Promise<void> {
    const llave = {
      asociadoId_plataformaClave: { asociadoId: asociado.id, plataformaClave: clave },
    };
    const previo = await tx.asociadoCategoria.findUnique({ where: llave });
    const autorizacion = await this.autorizacionInicial(tx, asociado, previo?.estado, activo);
    if (previo) {
      await tx.asociadoCategoria.update({ where: llave, data: { activo, ...autorizacion } });
    } else if (activo) {
      await tx.asociadoCategoria.create({
        data: { asociadoId: asociado.id, plataformaClave: clave, ...autorizacion },
      });
    }
  }

  private async proponerCobertura(
    tx: Tx,
    asociado: Asociado,
    actor: UsuarioAutenticado,
    datos: Omit<Prisma.CoberturaAsociadoUncheckedCreateInput, 'asociadoId' | 'estado'>,
  ): Promise<void> {
    await tx.coberturaAsociado.updateMany({
      where: { asociadoId: asociado.id, estado: EstadoCobertura.PENDIENTE },
      data: { estado: EstadoCobertura.REEMPLAZADA },
    });
    const config = await tx.configuracionNegocio.findUnique({ where: { id: 1 } });
    // Lo que cambia el administrador no se lo tiene que autorizar a si mismo.
    const directa =
      asociado.estado === EstadoAsociado.ACTIVO &&
      (actor.rol !== ROL_ASOCIADO || config?.asociadosAutorizarCobertura === false);
    const { id } = await tx.coberturaAsociado.create({
      data: { ...datos, asociadoId: asociado.id },
      select: { id: true },
    });
    if (directa) await this.autorizarCobertura(tx, asociado.id, id, actor);
  }

  /** La nueva manda y la anterior queda como historia. */
  async autorizarCobertura(
    tx: Tx,
    asociadoId: string,
    coberturaId: string,
    actor: UsuarioAutenticado,
  ): Promise<void> {
    await tx.coberturaAsociado.updateMany({
      where: { asociadoId, estado: EstadoCobertura.AUTORIZADA },
      data: { estado: EstadoCobertura.REEMPLAZADA },
    });
    await tx.coberturaAsociado.update({
      where: { id: coberturaId },
      data: {
        estado: EstadoCobertura.AUTORIZADA,
        motivo: null,
        resueltoEn: new Date(),
        resueltoPorNombre: actor.nombre,
      },
    });
  }

  private async coberturaADto(
    db: Tx | PrismaService,
    c: CoberturaAsociado,
  ): Promise<CoberturaGuardadaDto> {
    const zonas = c.zonaIds.length
      ? await db.zonaCobertura.findMany({ where: { id: { in: c.zonaIds } } })
      : [];
    return {
      id: c.id,
      estado: c.estado,
      radio:
        c.radioKm && c.centroLat && c.centroLng
          ? {
              centro: { lat: c.centroLat.toNumber(), lng: c.centroLng.toNumber() },
              km: c.radioKm.toNumber(),
            }
          : null,
      colonias: c.colonias as unknown as ColoniaCobertura[],
      zonas: zonas.map((z) => ({
        id: z.id,
        nombre: z.nombre,
        poligono: z.poligono as unknown as Punto[],
      })),
      poligonos: c.poligonos as unknown as Punto[][],
      motivo: c.motivo,
      creadoEn: c.creadoEn.toISOString(),
    };
  }
}
