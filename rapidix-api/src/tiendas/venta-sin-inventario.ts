import { MetodoEntrega } from '@prisma/client';
import type { FaltanteEnTienda } from './tiendas.service';

/**
 * Vender sin inventario en el mostrador: si el cliente pide 10 y la tienda
 * tiene 5, se le cobran los 10, se lleva 5 y la tienda le queda debiendo 5.
 * Funciones puras, sin base de datos, para que la previsualizacion, el
 * confirmar y la entrega decidan igual.
 */

/**
 * De lo que la tienda no alcanza a surtir, lo que si impide confirmar.
 *
 * Con "Permitir vender sin inventario" encendido la falta de piezas deja de
 * bloquear, salvo en dos casos:
 *
 * - Lo que la tienda deshabilito en PDV -> Inventario: es su decision de no
 *   venderlo, no una falta de piezas.
 * - Lo que va a domicilio: ese pedido lo surten Operaciones y Rutas, y no hay
 *   mostrador que le deba nada al cliente.
 *
 * Que el pedido quede pagado lo revisa el checkout, que es quien sabe si sale
 * a credito.
 */
export function faltantesQueBloquean(
  faltantes: FaltanteEnTienda[],
  { permitida, metodoEntrega }: { permitida: boolean; metodoEntrega: MetodoEntrega },
): FaltanteEnTienda[] {
  if (!permitida || metodoEntrega !== MetodoEntrega.TIENDA) return faltantes;
  return faltantes.filter((f) => f.deshabilitado);
}

/**
 * Lo que se entrega de una linea y lo que se queda debiendo, con `enAnaquel`
 * piezas en la tienda. Un saldo negativo (piezas que ya se deben de otros
 * pedidos) cuenta como cero: no hay nada que dar.
 */
export function repartirEntrega(
  pedidas: number,
  enAnaquel: number,
): { entregadas: number; pendientes: number } {
  const entregadas = Math.min(Math.max(pedidas, 0), Math.max(enAnaquel, 0));
  return { entregadas, pendientes: Math.max(pedidas, 0) - entregadas };
}

/**
 * Las piezas del anaquel que le tocan a un pedido al entregarse: las mismas
 * que la caja le ofrecio al venderlo, para que lo que se debe sea lo que se
 * aviso.
 *
 * El saldo de la tienda ya tiene restado lo que se debe a otros clientes, asi
 * que en el anaquel hay `saldo + deuda`. De eso, lo prometido a otros pedidos
 * sin entregar es de ellos: `prometido` cuenta tambien a este pedido, y por
 * eso se le suma `propias`.
 */
export function libreParaEntregar({
  saldo,
  deuda,
  prometido,
  propias,
}: {
  saldo: number;
  deuda: number;
  prometido: number;
  propias: number;
}): number {
  return saldo + deuda - (prometido - propias);
}

/** El aviso de la caja para un faltante que no bloquea: se vende y se debe. */
export function avisoDeFaltante(f: FaltanteEnTienda): string {
  const faltan = f.pedido - f.disponible;
  return f.disponible === 0
    ? `${f.nombre}: la tienda no tiene existencias; se le quedan debiendo ${faltan}.`
    : `${f.nombre}: hay ${f.disponible}; se le quedan debiendo ${faltan}.`;
}
