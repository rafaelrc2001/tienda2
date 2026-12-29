import { Prisma } from '@prisma/client';

/**
 * Los productos que son mercancia del catalogo de siempre: Tienda y Alimentos.
 *
 * En `productos` tambien viven los del Centro de Asociados (recargas, pago de
 * servicios, tramites...), que no tienen bodega ni van al carrito. Toda lectura
 * del catalogo de venta pasa por aqui para que una recarga no salga en la
 * Tienda ni en el inventario.
 */
export const EN_CATALOGO = {
  eliminadoEn: null,
  categoria: { plataforma: { enTienda: true } },
} satisfies Prisma.ProductoWhereInput;

/** Lo que ademas se puede comprar: lo inactivo sigue en el panel, no a la venta. */
export const EN_VENTA = {
  ...EN_CATALOGO,
  activo: true,
} satisfies Prisma.ProductoWhereInput;
