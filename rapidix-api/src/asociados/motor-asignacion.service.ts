import { Injectable } from '@nestjs/common';
import {
  EstadoAsignacion,
  EstadoAsociado,
  EstadoAutorizacion,
  EstadoCobertura,
  EstadoOrden,
  Prisma,
} from '@prisma/client';
import { importeDeLinea } from '../catalogo/precios';
import { PrismaService } from '../prisma/prisma.service';
import { ColoniaCobertura, Destino, Punto } from './cobertura';
import { creditoDisponible } from './cuenta';
import {
  cuentasDeLinea,
  exposicionHoy,
  LineaPorAceptar,
  modeloDe,
  OrdenPorAceptar,
} from './motor-financiero';
import { MotorFinancieroService } from './motor-financiero.service';
import {
  AsociadoEnMotor,
  distanciaA,
  EN_CURSO,
  faltaEnBodega,
  LineaPedida,
  motivoNoElegible,
  OrdenPorAsignar,
  porPreferencia,
  quienDebeSurtir,
  SIN_CERRAR,
  SIN_DUENO,
} from './ordenes';
import { ReservasAsociadosService } from './reservas-asociados.service';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

/** Quien se hace cargo de un pedido a domicilio. */
export type Surtido =
  | { por: 'BODEGA' }
  | { por: 'ASOCIADOS' }
  | { por: 'NADIE'; codigo: 'SIN_ASOCIADO_EN_ZONA'; mensaje: string };

const AUTORIZADO = { activo: true, estado: EstadoAutorizacion.AUTORIZADO };

/** Productos que se pueden mandar a un asociado: lo dicen el y su categoria. */
export const ASIGNABLE = {
  eliminadoEn: null,
  activo: true,
  permiteAsignacion: true,
  tipoGanancia: { not: null },
  categoria: { plataforma: { activa: true, permiteAsignacion: true } },
} satisfies Prisma.ProductoWhereInput;

/** Lo que no lleva inventario se puede pedir sin tope; el cable no admite Infinity. */
const SIN_TOPE = 9999;

/** Llave del candado de asignacion en Postgres. Cualquier numero fijo sirve. */
const CANDADO = 620_601;

/** `30/12/2026`. La columna es DATE: se lee en UTC. */
const fechaCorta = (f: Date): string => f.toISOString().slice(0, 10).split('-').reverse().join('/');

/** Los campos de la direccion de un pedido que dicen donde cae. */
export function destinoDe(direccion: Record<string, unknown> | null | undefined): Destino {
  const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
  const lat = direccion?.lat;
  const lng = direccion?.lng;
  return {
    punto: typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : null,
    colonia: texto(direccion?.colonia),
    cp: texto(direccion?.cp),
  };
}

/**
 * Motor de asignacion (spec 05, 7.4): decide si un pedido lo surte bodega o los
 * asociados, y a quienes se les puede ofrecer.
 *
 * No depende de los modulos de pedidos ni de catalogo: son ellos quienes le
 * preguntan. Las acciones sobre una orden viven en `OrdenesAsociadosService`.
 */
@Injectable()
export class MotorAsignacionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reservas: ReservasAsociadosService,
    private readonly finanzas: MotorFinancieroService,
  ) {}

  // ----------------------------------------------------------------
  // Bodega o asociados
  // ----------------------------------------------------------------

  /**
   * Pone en fila las compras que van a asociados y las aceptaciones. Sin el, dos
   * compras simultaneas contarian la misma existencia, que hasta la aceptacion
   * no se aparta. Se toma antes que cualquier otra fila de una orden.
   */
  async bloquear(tx: Tx): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CANDADO}::bigint)`;
  }

  /**
   * Quien surte un pedido a domicilio. Primero la bodega.
   *
   * `cuentaInventario`: si bodega descuenta existencias en este pedido
   * (`controlaInventario`). Con `tx` se decide de verdad y se toma el candado;
   * sin el es para previsualizar, y `destino` puede ser nulo.
   */
  async decidir(
    items: LineaPedida[],
    destino: Destino | null,
    cuentaInventario: boolean,
    tx?: Tx,
  ): Promise<Surtido> {
    const db = tx ?? this.prisma;
    const lineas = MotorAsignacionService.juntar(items);
    const productos = await this.productosDe(db, lineas);
    const enBodega = lineas.flatMap((l) => {
      const p = productos.get(l.productoId);
      return p ? [{ ...l, ...p }] : [];
    });
    // Lo que ya no existe lo rechaza `CarritoService.resolver`.
    if (enBodega.length < lineas.length) return { por: 'BODEGA' };

    const quien = quienDebeSurtir(enBodega, cuentaInventario);
    if (quien === 'BODEGA') return { por: 'BODEGA' };

    if (quien === 'ASOCIADOS') {
      if (tx) await this.bloquear(tx);
      if (await this.alcanza(db, { lineas: enBodega, destino, exposicion: null }))
        return { por: 'ASOCIADOS' };
    }
    const faltan = enBodega.filter((l) => faltaEnBodega(l, cuentaInventario));
    const nombres = faltan.map((l) => l.nombre).join(', ');
    return {
      por: 'NADIE',
      codigo: 'SIN_ASOCIADO_EN_ZONA',
      mensaje:
        faltan.length === enBodega.length
          ? `Por ahora no hay quien surta en tu zona: ${nombres}. Prueba con menos piezas o más tarde.`
          : `No podemos entregar todo junto. Pide aparte o quita: ${nombres}.`,
    };
  }

  /** Cuales de estos productos se pueden mandar a un asociado. */
  async asignables(productoIds: string[]): Promise<Set<string>> {
    if (productoIds.length === 0) return new Set();
    const productos = await this.prisma.producto.findMany({
      where: { ...ASIGNABLE, id: { in: productoIds } },
      select: { id: true },
    });
    return new Set(productos.map((p) => p.id));
  }

  /** Alguien puede con todo, y descontando lo ya prometido sigue habiendo. */
  private async alcanza(db: Db, orden: OrdenPorAsignar): Promise<boolean> {
    const todos = await this.cargar(
      db,
      orden.lineas.map((l) => l.productoId),
    );
    const elegibles = todos.filter((a) => motivoNoElegible(a, orden) === null);
    if (elegibles.length === 0) return false;
    // Las piezas se reparten entre todos los que cubren la entrega, puedan o no
    // con la orden completa: las ordenes que esperan tambien son de ellos.
    const enZona = todos.filter(
      (a) =>
        motivoNoElegible(a, {
          ...orden,
          lineas: orden.lineas.map((l) => ({ ...l, requiereInventario: false })),
        }) === null,
    );
    const prometido = await this.prometido(
      db,
      enZona.map((a) => a.id),
    );
    return orden.lineas.every(
      (l) =>
        !l.requiereInventario ||
        enZona.reduce((s, a) => s + (a.existencias.get(l.productoId) ?? 0), 0) -
          (prometido.get(l.productoId) ?? 0) >=
          l.cantidad,
    );
  }

  /**
   * Piezas que los asociados pueden surtir de una vez, por producto. Sin
   * direccion todavia: es para que la Tienda no los pinte agotados.
   */
  async publicables(productoIds?: string[]): Promise<Map<string, number>> {
    const productos = await this.prisma.producto.findMany({
      where: { ...ASIGNABLE, ...(productoIds && { id: { in: productoIds } }) },
      select: {
        id: true,
        requiereInventario: true,
        categoria: { select: { plataformaClave: true } },
      },
    });
    if (productos.length === 0) return new Map();
    const ids = productos.map((p) => p.id);
    const asociados = (await this.cargar(this.prisma, ids)).filter(
      (a) => a.disponible && a.cobertura,
    );
    const prometido = await this.prometido(
      this.prisma,
      asociados.map((a) => a.id),
    );
    const salida = new Map<string, number>();
    for (const p of productos) {
      const quienes = asociados.filter(
        (a) => a.productos.has(p.id) && a.categorias.has(p.categoria.plataformaClave),
      );
      if (quienes.length === 0) continue;
      const cuanto = quienes.map((a) => a.existencias.get(p.id) ?? 0);
      const piezas = p.requiereInventario
        ? Math.min(
            Math.max(...cuanto),
            cuanto.reduce((s, n) => s + n, 0) - (prometido.get(p.id) ?? 0),
          )
        : SIN_TOPE;
      if (piezas > 0) salida.set(p.id, piezas);
    }
    return salida;
  }

  // ----------------------------------------------------------------
  // Ordenes de un pedido
  // ----------------------------------------------------------------

  /** Abre la orden de un pedido que surten los asociados y la ofrece. */
  async abrirDePedido(tx: Tx, pedidoId: string): Promise<void> {
    const pedido = await tx.pedido.findUniqueOrThrow({
      where: { id: pedidoId },
      include: {
        items: { include: { producto: { include: { categoria: true } } } },
        cliente: { select: { nombre: true, telefono: true } },
      },
    });
    const d = (pedido.direccion ?? {}) as Record<string, unknown>;
    const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
    const destino = destinoDe(d);
    const { id } = await tx.ordenAsociado.create({
      data: {
        folio: pedido.folio,
        plataformaClave: pedido.items[0].producto.categoria.plataformaClave,
        pedidoId,
        contactoNombre: texto(d.quienRecibe) ?? pedido.cliente.nombre,
        contactoTelefono: texto(d.telefono) ?? pedido.cliente.telefono,
        direccion: [texto(d.calle), texto(d.colonia), texto(d.cp), texto(d.ciudad)]
          .filter(Boolean)
          .join(', '),
        referencias: texto(d.referencias),
        colonia: destino.colonia,
        cp: destino.cp,
        lat: destino.punto?.lat,
        lng: destino.punto?.lng,
        tiempoEstimado: pedido.fechaEntrega
          ? [fechaCorta(pedido.fechaEntrega), pedido.horarioEntrega].filter(Boolean).join(' · ')
          : null,
        lineas: {
          create: pedido.items.map((i) => ({
            productoId: i.productoId,
            nombre: i.nombre,
            unidad: i.unidad,
            cantidad: i.cantidad,
            precioUnitario: i.precioUnitario,
            instrucciones: i.instrucciones,
          })),
        },
      },
      select: { id: true },
    });
    await this.ofrecer(tx, id);
  }

  /**
   * Busca candidatos y publica la orden. Con alguien queda DISPONIBLE y empieza
   * a correr su plazo; sin nadie, NUEVA, o RECHAZADA si los que podian ya
   * dijeron que no.
   */
  async ofrecer(tx: Tx, ordenId: string): Promise<EstadoOrden> {
    const orden = await tx.ordenAsociado.findUniqueOrThrow({
      where: { id: ordenId },
      include: { asignaciones: true },
    });
    const descartados = new Set(
      orden.asignaciones
        .filter((a) => a.estado !== EstadoAsignacion.CANDIDATO)
        .map((a) => a.asociadoId),
    );
    const candidatos = (await this.evaluar(tx, ordenId)).filter(
      (c) => c.motivo === null && !descartados.has(c.asociado.id),
    );
    await tx.asignacionPedido.deleteMany({
      where: { ordenId, estado: EstadoAsignacion.CANDIDATO },
    });
    await tx.asignacionPedido.createMany({
      data: candidatos.map((c) => ({
        ordenId,
        asociadoId: c.asociado.id,
        distanciaKm: c.distanciaKm,
      })),
    });
    const config = await tx.configuracionNegocio.findUnique({ where: { id: 1 } });
    const estado =
      candidatos.length > 0
        ? EstadoOrden.DISPONIBLE
        : orden.asignaciones.some((a) => a.estado === EstadoAsignacion.RECHAZADA)
          ? EstadoOrden.RECHAZADA
          : EstadoOrden.NUEVA;
    await tx.ordenAsociado.update({
      where: { id: ordenId },
      data: {
        estado,
        venceEn:
          estado === EstadoOrden.DISPONIBLE
            ? new Date(Date.now() + (config?.asociadosMinutosAceptar ?? 60) * 60_000)
            : null,
      },
    });
    return estado;
  }

  /** El pedido se cancelo: la orden se cierra y sus piezas vuelven al asociado. */
  async cancelarDePedido(tx: Tx, pedidoId: string, motivo: string): Promise<void> {
    await this.reservas.liberar(tx, pedidoId);
    await tx.ordenAsociado.updateMany({
      where: { pedidoId, estado: { in: [...SIN_DUENO, ...EN_CURSO] } },
      data: { estado: EstadoOrden.CANCELADA, motivo, venceEn: null },
    });
    const orden = await tx.ordenAsociado.findUnique({ where: { pedidoId }, select: { id: true } });
    if (orden) await this.finanzas.liberar(tx, orden.id);
  }

  /**
   * Finanzas cambio lo que el asociado va a cobrar en la puerta (el precio o el
   * estatus de pago): con el cambia lo que compromete de su limite.
   */
  async revisarCredito(tx: Tx, pedidoId: string): Promise<void> {
    const orden = await tx.ordenAsociado.findFirst({
      where: { pedidoId, estado: { in: SIN_CERRAR } },
      select: { id: true },
    });
    if (orden) await this.finanzas.recomprometer(tx, orden.id);
  }

  /**
   * Finanzas cambio un precio. Mientras nadie la acepte, la ganancia por
   * porcentaje sigue al precio; aceptada, su remuneracion ya esta congelada (4.3).
   *
   * Lo que vende el asociado es otra cosa: el cliente le paga a el, asi que su
   * venta es lo que de verdad se cobra. La comision se recalcula con la misma
   * regla con la que acepto.
   */
  async cambiarPrecio(
    tx: Tx,
    pedidoId: string,
    productoId: string,
    precioUnitario: Prisma.Decimal,
  ): Promise<void> {
    await tx.ordenAsociadoLinea.updateMany({
      where: { productoId, orden: { pedidoId, estado: { in: SIN_DUENO } } },
      data: { precioUnitario },
    });

    const lineas = await tx.ordenAsociadoLinea.findMany({
      where: { productoId, orden: { pedidoId, estado: { in: SIN_CERRAR } } },
      include: { regla: true },
    });
    for (const l of lineas) {
      if (!l.regla || !modeloDe(l.regla.modeloFinanciero).vendeLoSuyo) continue;
      // Quien vende lo suyo no gana sobre el costo: no se usa.
      const costoBase = new Prisma.Decimal(0);
      const antes = importeDeLinea(l.precioUnitario, l.cantidad).minus(l.comision ?? 0);
      const { comision, neto } = cuentasDeLinea(l.regla, { ...l, precioUnitario, costoBase });
      await tx.ordenAsociadoLinea.update({
        where: { id: l.id },
        data: { precioUnitario, comision },
      });
      await tx.ordenAsociado.update({
        where: { id: l.ordenId },
        data: { ganancia: { increment: neto.minus(antes) } },
      });
    }
  }

  /** Pasa a VENCIDA lo que nadie acepto a tiempo. Se llama antes de leer. */
  async vencer(): Promise<void> {
    await this.prisma.ordenAsociado.updateMany({
      where: { estado: EstadoOrden.DISPONIBLE, venceEn: { lte: new Date() } },
      data: { estado: EstadoOrden.VENCIDA },
    });
  }

  // ----------------------------------------------------------------
  // Elegibilidad
  // ----------------------------------------------------------------

  /** Los asociados activos frente a una orden, con el motivo de los que no pueden. */
  async evaluar(
    db: Db,
    ordenId: string,
    soloId?: string,
  ): Promise<{ asociado: AsociadoEnMotor; motivo: string | null; distanciaKm: number | null }[]> {
    const orden = await db.ordenAsociado.findUniqueOrThrow({
      where: { id: ordenId },
      include: {
        lineas: { include: { producto: { include: { categoria: true } } } },
        pedido: { include: { pagos: { select: { monto: true } } } },
      },
    });
    const porAsignar = MotorAsignacionService.porAsignar(orden);
    const asociados = await this.cargar(
      db,
      porAsignar.lineas.map((l) => l.productoId),
      soloId,
    );
    return asociados
      .map((asociado) => ({
        asociado,
        motivo: motivoNoElegible(asociado, porAsignar),
        distanciaKm: distanciaA(asociado, porAsignar.destino),
        enCurso: asociado.enCurso,
      }))
      .sort(porPreferencia);
  }

  static porAsignar(
    orden: Omit<OrdenPorAceptar, 'lineas'> & {
      colonia: string | null;
      cp: string | null;
      lat: Prisma.Decimal | null;
      lng: Prisma.Decimal | null;
      lineas: (LineaPorAceptar & {
        producto: { requiereInventario: boolean; categoria: { plataformaClave: string } };
      })[];
    },
  ): OrdenPorAsignar {
    return {
      exposicion: exposicionHoy(orden),
      lineas: orden.lineas.map((l) => ({
        productoId: l.productoId,
        cantidad: l.cantidad,
        plataformaClave: l.producto.categoria.plataformaClave,
        requiereInventario: l.producto.requiereInventario,
      })),
      destino: {
        punto:
          orden.lat && orden.lng ? { lat: orden.lat.toNumber(), lng: orden.lng.toNumber() } : null,
        colonia: orden.colonia,
        cp: orden.cp,
      },
    };
  }

  /** Los asociados activos (o uno, este como este) con lo que mira el motor. */
  async cargar(db: Db, productoIds: string[], soloId?: string): Promise<AsociadoEnMotor[]> {
    const ids = [...new Set(productoIds)];
    const filas = await db.asociado.findMany({
      where: soloId ? { id: soloId } : { estado: EstadoAsociado.ACTIVO },
      include: {
        // Un producto o una categoria que el catalogo retiro ya no se asigna.
        categorias: { where: { ...AUTORIZADO, plataforma: { activa: true } } },
        productos: { where: { ...AUTORIZADO, productoId: { in: ids }, producto: ASIGNABLE } },
        coberturas: { where: { estado: EstadoCobertura.AUTORIZADA } },
        inventario: { where: { productoId: { in: ids } } },
        cuenta: true,
        _count: { select: { ordenes: { where: { estado: { in: EN_CURSO } } } } },
      },
    });
    const zonaIds = [...new Set(filas.flatMap((a) => a.coberturas.flatMap((c) => c.zonaIds)))];
    const zonas = new Map(
      zonaIds.length
        ? (await db.zonaCobertura.findMany({ where: { id: { in: zonaIds } } })).map((z) => [
            z.id,
            z.poligono as unknown as Punto[],
          ])
        : [],
    );
    return filas.map((a) => {
      const c = a.coberturas.at(0);
      return {
        id: a.id,
        nombre: a.nombreProveedor ?? a.nombreCompleto ?? a.telefono,
        activo: a.estado === EstadoAsociado.ACTIVO,
        disponible: a.disponible,
        maxOrdenes: a.maxOrdenes,
        enCurso: a._count.ordenes,
        ubicacion: a.lat && a.lng ? { lat: a.lat.toNumber(), lng: a.lng.toNumber() } : null,
        cobertura: c
          ? {
              radio:
                c.radioKm && c.centroLat && c.centroLng
                  ? {
                      centro: { lat: c.centroLat.toNumber(), lng: c.centroLng.toNumber() },
                      km: c.radioKm.toNumber(),
                    }
                  : null,
              colonias: c.colonias as unknown as ColoniaCobertura[],
              poligonos: [
                ...(c.poligonos as unknown as Punto[][]),
                ...c.zonaIds.flatMap((id) => {
                  const zona = zonas.get(id);
                  return zona ? [zona] : [];
                }),
              ],
            }
          : null,
        categorias: new Set(a.categorias.map((x) => x.plataformaClave)),
        productos: new Set(a.productos.map((x) => x.productoId)),
        existencias: new Map(a.inventario.map((i) => [i.productoId, i.total - i.reservado])),
        credito: a.cuenta ? creditoDisponible(a.cuenta) : new Prisma.Decimal(0),
      };
    });
  }

  /**
   * Piezas de pedidos que esperan a alguno de estos asociados: ya estan vendidas.
   * Las NUEVAS no tienen candidato (p. ej. todos llegaron a su limite de deuda),
   * asi que cuentan para todos: no se vende dos veces la misma pieza.
   */
  private async prometido(db: Db, asociadoIds: string[]): Promise<Map<string, number>> {
    const filas = await db.ordenAsociadoLinea.groupBy({
      by: ['productoId'],
      where: {
        orden: {
          estado: { in: SIN_DUENO },
          pedidoId: { not: null },
          OR: [
            { estado: EstadoOrden.NUEVA },
            { asignaciones: { some: { asociadoId: { in: asociadoIds } } } },
          ],
        },
      },
      _sum: { cantidad: true },
    });
    return new Map(filas.map((f) => [f.productoId, f._sum.cantidad ?? 0]));
  }

  private async productosDe(
    db: Db,
    lineas: LineaPedida[],
  ): Promise<
    Map<
      string,
      {
        nombre: string;
        agotado: boolean;
        aptInventario: number;
        asignable: boolean;
        requiereInventario: boolean;
        plataformaClave: string;
      }
    >
  > {
    const productos = await db.producto.findMany({
      where: { id: { in: lineas.map((l) => l.productoId) }, eliminadoEn: null },
      include: { categoria: { include: { plataforma: true } } },
    });
    return new Map(
      productos.map((p) => [
        p.id,
        {
          nombre: p.nombre,
          agotado: p.agotado,
          aptInventario: p.aptInventario,
          // Lo mismo que `ASIGNABLE`, sobre la fila ya leida.
          asignable:
            p.activo &&
            p.permiteAsignacion &&
            p.tipoGanancia !== null &&
            p.categoria.plataforma.activa &&
            p.categoria.plataforma.permiteAsignacion,
          requiereInventario: p.requiereInventario,
          plataformaClave: p.categoria.plataformaClave,
        },
      ]),
    );
  }

  /** Un producto repetido es una sola linea, como en `CarritoService.resolver`. */
  private static juntar(items: LineaPedida[]): LineaPedida[] {
    const suma = new Map<string, number>();
    for (const i of items) suma.set(i.productoId, (suma.get(i.productoId) ?? 0) + i.cantidad);
    return [...suma].map(([productoId, cantidad]) => ({ productoId, cantidad }));
  }
}
