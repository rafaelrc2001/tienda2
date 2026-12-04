import { EstadoPago, EstadoPedido, MetodoPago, Prisma } from '@prisma/client';

/**
 * Reglas del eje del dinero. Funciones puras, sin base de datos: las usa
 * `FinanzasService` para decidir y la pantalla (via la API) para saber que
 * boton encender, igual que `flujo.ts` con el eje fisico.
 *
 * A diferencia del avance fisico, aqui **no hay secuencia**: Finanzas mueve el
 * pedido de cualquier estado a cualquier otro. Lo unico que existe es un
 * destino terminal (cancelado), un candado sobre el (la mercancia que ya
 * salio de bodega) y otro sobre "Pagado" (la cuenta por cobrar, que se paga
 * con sus pagos y no con un boton).
 */

/** Nombre legible de cada estado, para los mensajes y para la interfaz. */
export const NOMBRE_ESTADO_PAGO: Readonly<Record<EstadoPago, string>> = {
  PAGO_PENDIENTE: 'Pago pendiente',
  RETENER: 'Retener',
  CREDITO: 'Crédito',
  REEMBOLSADO: 'Reembolsado',
  PAGADO: 'Pagado',
  CANCELADO: 'Cancelado',
};

/**
 * El orden en que Finanzas ve los botones. Es el del prototipo: primero lo que
 * frena o deja seguir, al final lo que cierra el pedido.
 *
 * No hay "Liberar": el pago pendiente deja avanzar por si solo (ver
 * `esLiberado` en `flujo.ts`) y pulsar un boton por cada pedido solo hacia
 * lento el proceso. La migracion `quitar_liberar` paso a PAGO_PENDIENTE los
 * pedidos que lo tenian.
 */
export const ESTADOS_PAGO: readonly EstadoPago[] = [
  EstadoPago.PAGO_PENDIENTE,
  EstadoPago.RETENER,
  EstadoPago.CREDITO,
  EstadoPago.REEMBOLSADO,
  EstadoPago.PAGADO,
  EstadoPago.CANCELADO,
];

/**
 * Estados fisicos en los que la mercancia ya no esta en bodega. Cancelar
 * despues de esto no es cancelar sino registrar una devolucion, y eso todavia
 * no existe: se prefiere frenar a dejar el inventario descuadrado.
 */
const FUERA_DE_BODEGA: readonly EstadoPedido[] = [
  EstadoPedido.RECOLECTADO,
  EstadoPedido.EN_RUTA,
  EstadoPedido.ENTREGADO,
  // Ya salio entero del saldo de la tienda: lo que se debe tambien.
  EstadoPedido.PENDIENTE_ENTREGA,
];

export type CodigoBloqueoPago =
  | 'PAGO_TERMINAL'
  | 'MERCANCIA_FUERA'
  | 'PEDIDO_EN_CXC'
  | 'MISMO_ESTADO'
  | 'PAGO_RECIBIDO'
  | 'EN_CAMINO'
  | 'YA_FACTURADO';

export interface BloqueoPago {
  codigo: CodigoBloqueoPago;
  mensaje: string;
}

/** Lo minimo de un pedido que hace falta para decidir. */
export interface PedidoEnPago {
  estado: EstadoPedido;
  estadoPago: EstadoPago;
  /** Es una cuenta por cobrar con saldo: entregado a credito y aun debe. */
  enCxc?: boolean;
}

/**
 * Que hay que hacer con un cambio de estatus de pago.
 *
 * `aclaracion` es el unico caso en que se acepta el estado que ya tiene:
 * re-cancelar con una nota para explicar mejor una cancelacion. No repite los
 * efectos —el inventario ya volvio—, solo deja el renglon en la bitacora.
 */
export type Resultado = { accion: 'cambiar' } | { accion: 'aclaracion' } | { bloqueo: BloqueoPago };

/**
 * Decide si Finanzas puede dejar el pedido en `destino`.
 *
 * `hayNota` solo importa para la aclaracion: cancelar dos veces sin explicar
 * nada no aporta un renglon que valga la pena.
 */
export function evaluarCambioPago(
  pedido: PedidoEnPago,
  destino: EstadoPago,
  hayNota = false,
): Resultado {
  // Cancelado es terminal: el inventario ya regreso y el saldo ya se devolvio.
  // Si el cliente retoma la compra se levanta un pedido nuevo.
  if (pedido.estadoPago === EstadoPago.CANCELADO) {
    if (destino === EstadoPago.CANCELADO && hayNota) return { accion: 'aclaracion' };
    return {
      bloqueo: {
        codigo: 'PAGO_TERMINAL',
        mensaje:
          'Un pedido cancelado ya no cambia de estatus: su inventario regresó a bodega. ' +
          'Si el cliente retoma la compra, levanta un pedido nuevo.',
      },
    };
  }

  if (destino === EstadoPago.CANCELADO && FUERA_DE_BODEGA.includes(pedido.estado)) {
    return {
      bloqueo: {
        codigo: 'MERCANCIA_FUERA',
        mensaje:
          `El pedido ya salió de bodega: no se puede cancelar. ` +
          'Regístralo como devolución cuando regrese la mercancía.',
      },
    };
  }

  // Una cuenta por cobrar no se paga con un boton: se paga con sus pagos, que
  // son los que dejan fecha, metodo e ingreso. Marcarla aqui la dejaria
  // pagada y con saldo a la vez, y ese dinero no estaria en ningun libro.
  if (destino === EstadoPago.PAGADO && pedido.enCxc) {
    return {
      bloqueo: {
        codigo: 'PEDIDO_EN_CXC',
        mensaje:
          'Ese pedido es una cuenta por cobrar: registra su pago en CXC. ' +
          'Al quedar en cero pasa a Pagado solo.',
      },
    };
  }

  if (destino === pedido.estadoPago) {
    return {
      bloqueo: {
        codigo: 'MISMO_ESTADO',
        mensaje: `El pedido ya está en "${NOMBRE_ESTADO_PAGO[destino]}".`,
      },
    };
  }

  return { accion: 'cambiar' };
}

/** Lo minimo para decidir si alguien que no es Finanzas puede cancelar. */
export interface PedidoCancelable {
  estado: EstadoPedido;
  estadoPago: EstadoPago;
  total: Prisma.Decimal;
  pagadoConBilletera: Prisma.Decimal;
}

/**
 * Decide si el pedido se puede cancelar **fuera de Finanzas**: el cliente
 * desde Mis Pedidos, o la tienda cuando nadie pasa a recogerlo.
 *
 * Son los candados de Finanzas (terminal, mercancia fuera de bodega) mas uno:
 * si ya entro dinero que no es de la billetera, no. La billetera se devuelve
 * sola al cancelar; una transferencia o un cobro en efectivo exigen un
 * reembolso que solo puede hacer Finanzas, y cancelarlo aqui dejaria ese
 * dinero sin dueno en ningun libro.
 *
 * Devuelve el candado, o `null` si se puede.
 */
export function bloqueoDeCancelacion(pedido: PedidoCancelable): BloqueoPago | null {
  const resultado = evaluarCambioPago(
    { estado: pedido.estado, estadoPago: pedido.estadoPago },
    EstadoPago.CANCELADO,
  );
  if ('bloqueo' in resultado) return resultado.bloqueo;

  const cobradoAparte = pedido.total.greaterThan(pedido.pagadoConBilletera);
  if (
    cobradoAparte &&
    (pedido.estadoPago === EstadoPago.PAGADO || pedido.estadoPago === EstadoPago.REEMBOLSADO)
  ) {
    return {
      codigo: 'PAGO_RECIBIDO',
      mensaje: 'El pedido ya está pagado: lo cancela Finanzas, que es quien devuelve el dinero.',
    };
  }
  return null;
}

/** Lo minimo para decidir si Finanzas puede cambiarle el precio a un renglon. */
export interface PedidoConPrecio {
  estado: EstadoPedido;
  estadoPago: EstadoPago;
  metodoPago: MetodoPago;
  /** Tiene CFDI, timbrado o timbrandose. */
  facturado: boolean;
}

/**
 * Decide si Finanzas puede cambiar el precio de un producto en este pedido: el
 * precio nuevo es lo que se cobra, asi que solo mientras no este pagado.
 *
 *  - Pagado, reembolsado o cancelado: el dinero ya se movio con el precio de
 *    antes; cambiarlo pediria devolver o cobrar una diferencia.
 *  - Facturado: el CFDI ya dice cuanto se cobro y no se corrige.
 *  - Recolectado o en ruta: el camion salio con el precio copiado en su carga
 *    (`CargaRepartidor.precioUnitario`) y la hoja del repartidor cobra ese.
 *  - Entregado en efectivo y pendiente: el repartidor ya lo cobro en la
 *    puerta, igual que lo cuenta la factura (`bloqueoDeFacturacion`).
 *
 * Lo demas se puede: antes de salir, y entregado a credito o por
 * transferencia que nadie ha validado. Devuelve el candado, o `null`.
 */
export function bloqueoDeCambioDePrecio(pedido: PedidoConPrecio): BloqueoPago | null {
  if (pedido.estadoPago === EstadoPago.CANCELADO) {
    return { codigo: 'PAGO_TERMINAL', mensaje: 'Un pedido cancelado ya no cambia de precio.' };
  }
  if (pedido.estadoPago === EstadoPago.PAGADO || pedido.estadoPago === EstadoPago.REEMBOLSADO) {
    return {
      codigo: 'PAGO_RECIBIDO',
      mensaje: 'El pedido ya está pagado: se cobró con el precio que tenía.',
    };
  }
  if (pedido.facturado) {
    return { codigo: 'YA_FACTURADO', mensaje: 'El pedido ya está facturado.' };
  }
  if (pedido.estado === EstadoPedido.RECOLECTADO || pedido.estado === EstadoPedido.EN_RUTA) {
    return {
      codigo: 'EN_CAMINO',
      mensaje:
        'El pedido va en camino y el repartidor cobra el precio con que salió. ' +
        'Cámbialo antes de que salga o cuando regrese a bodega.',
    };
  }
  if (
    pedido.estado === EstadoPedido.ENTREGADO &&
    pedido.metodoPago === MetodoPago.EFECTIVO &&
    pedido.estadoPago === EstadoPago.PAGO_PENDIENTE
  ) {
    return {
      codigo: 'PAGO_RECIBIDO',
      mensaje: 'El repartidor ya cobró este pedido en la puerta con el precio que tenía.',
    };
  }
  return null;
}

/** Lo que la pantalla necesita para pintar cada uno de los siete botones. */
export interface BotonPago {
  estado: EstadoPago;
  titulo: string;
  /** Es el que tiene ahora: se pinta apagado pero no es un error. */
  actual: boolean;
  /** Por que no se puede pulsar; `null` si se puede. */
  bloqueo: BloqueoPago | null;
}

/**
 * Los botones con su candado resuelto. Lo calcula la API para que la interfaz
 * no lleve copia de las reglas, igual que `pasoPendiente()` en el eje fisico.
 */
export function botonesDePago(pedido: PedidoEnPago): BotonPago[] {
  return ESTADOS_PAGO.map((estado) => {
    const resultado = evaluarCambioPago(pedido, estado);
    const actual = estado === pedido.estadoPago;
    return {
      estado,
      titulo: NOMBRE_ESTADO_PAGO[estado],
      actual,
      // "Ya es el estatus actual" no es un candado que haya que explicar: el
      // boton se apaga porque no hay nada que hacer, no porque algo lo frene.
      bloqueo: actual || !('bloqueo' in resultado) ? null : resultado.bloqueo,
    };
  });
}
