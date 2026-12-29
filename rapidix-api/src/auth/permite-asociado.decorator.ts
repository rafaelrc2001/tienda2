import { SetMetadata } from '@nestjs/common';

export const PERMITE_ASOCIADO_KEY = 'permiteAsociado';

/**
 * Abre la ruta a los tokens de asociado, que en todo lo demas reciben 403.
 *
 * Va al reves que `@SoloPersonal` a proposito: hay rutas que solo piden tener
 * sesion, pensadas para clientes y personal, y un rol de fuera del negocio no
 * puede heredarlas. Lo que no lleve este decorador le esta cerrado.
 */
export const PermiteAsociado = (): MethodDecorator & ClassDecorator =>
  SetMetadata(PERMITE_ASOCIADO_KEY, true);
