import { ExecutionContext, ForbiddenException, Type } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { RolUsuario } from '@prisma/client';
import { RolesGuard } from '../auth/roles.guard';
import { SECCION_KEY } from '../auth/seccion.decorator';
import { PdvFacturacionController } from '../facturacion/pdv-facturacion.controller';
import { PdvController } from '../tiendas/pdv.controller';
import { FinanzasCortesDeCajaController } from './finanzas-cortes-de-caja.controller';
import { OperacionesTiendaController } from './operaciones-tienda.controller';
import { TurnosController } from './turnos.controller';

// Los controladores arrastran `AuthService`, y con el `@nestjs/jwt`, que Jest no
// transforma. Aqui solo se leen los decoradores: basta con una clase vacia.
jest.mock('@nestjs/jwt', () => ({ JwtService: class {} }));

/**
 * Aceptar el dinero de un corte de caja es de Finanzas. El PDV ensena el
 * detalle de sus turnos, pero solo para leer: ninguna de sus rutas acepta
 * dinero y el cajero no llega a la de Finanzas.
 */

/** Todos los controladores que cuelgan de la seccion `pdv`. */
const CONTROLADORES_PDV: Type[] = [
  TurnosController,
  PdvController,
  OperacionesTiendaController,
  PdvFacturacionController,
];

function rutasDe(controlador: Type): { metodo: string; ruta: string }[] {
  const prototipo = controlador.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(prototipo)
    .filter((metodo) => metodo !== 'constructor' && typeof prototipo[metodo] === 'function')
    .map((metodo) => ({
      metodo,
      ruta: String(Reflect.getMetadata(PATH_METADATA, prototipo[metodo] as object) ?? ''),
    }));
}

/** Lo minimo que el guard lee de una peticion: la clase, el metodo y el usuario. */
function contexto(controlador: Type, metodo: string, rol: RolUsuario): ExecutionContext {
  const prototipo = controlador.prototype as Record<string, () => unknown>;
  return {
    getHandler: () => prototipo[metodo],
    getClass: () => controlador,
    switchToHttp: () => ({ getRequest: () => ({ user: { sub: 'u1', rol } }) }),
  } as unknown as ExecutionContext;
}

describe('aceptar dinero no se puede desde el PDV', () => {
  it.each(CONTROLADORES_PDV.map((c) => [c.name, c] as const))(
    '%s es de la seccion pdv y no tiene ruta para aceptar dinero',
    (_nombre, controlador) => {
      expect(Reflect.getMetadata(SECCION_KEY, controlador)).toEqual(['pdv']);
      for (const { metodo, ruta } of rutasDe(controlador)) {
        expect(ruta).not.toMatch(/aceptar-dinero/);
        expect(metodo).not.toMatch(/aceptarDinero/i);
      }
    },
  );

  it('la unica ruta para aceptar dinero de un corte de caja es de Finanzas', () => {
    expect(Reflect.getMetadata(SECCION_KEY, FinanzasCortesDeCajaController)).toEqual(['finanzas']);
    expect(rutasDe(FinanzasCortesDeCajaController)).toContainEqual({
      metodo: 'aceptarDinero',
      ruta: ':id/aceptar-dinero',
    });
  });

  it('el cajero del PDV se queda fuera de la ruta de Finanzas (403)', () => {
    const guard = new RolesGuard(new Reflector());
    expect(() =>
      guard.canActivate(contexto(FinanzasCortesDeCajaController, 'aceptarDinero', RolUsuario.PDV)),
    ).toThrow(ForbiddenException);
  });

  it('Finanzas si pasa: la prueba de arriba no pasa por accidente', () => {
    const guard = new RolesGuard(new Reflector());
    expect(
      guard.canActivate(
        contexto(FinanzasCortesDeCajaController, 'aceptarDinero', RolUsuario.FINANZAS),
      ),
    ).toBe(true);
  });
});
