import { Module } from '@nestjs/common';
import { PedidosModule } from '../pedidos/pedidos.module';
import { InventarioModule } from '../inventario/inventario.module';
import { ConfiguracionModule } from '../configuracion/configuracion.module';
import { IngresosModule } from '../ingresos/ingresos.module';
import { RutasService } from './rutas.service';
import { CortesService } from './cortes.service';
import { RutasController } from './rutas.controller';
import { FinanzasCortesController } from './finanzas-cortes.controller';
import { EvidenciaController } from './evidencia.controller';
import { RutasCxcService } from './rutas-cxc.service';
import { RutasCxcController } from './rutas-cxc.controller';

/**
 * Rutas vive aparte de Pedidos aunque mueva pedidos: lo suyo es la jornada, el
 * camion y el corte, y toma prestado de `PedidosModule` lo que ya sabe mover el
 * eje fisico (`FlujoPedidosService`) y leer un pedido (`PedidosService`).
 *
 * Del corte cuelgan las otras dos: la mercancia devuelta vuelve a bodega por
 * `InventarioService`, y `ConfiguracionService` dice si el control de
 * inventario esta encendido para saber si hay que tocar el saldo. El dinero
 * que Finanzas acepta de un corte queda escrito por `IngresosService`.
 */
@Module({
  imports: [PedidosModule, InventarioModule, ConfiguracionModule, IngresosModule],
  // Rutas CXC antes que Rutas: sus rutas literales no deben quedar a la
  // sombra de un parametro que se agregue despues en `admin/rutas`.
  controllers: [RutasCxcController, RutasController, FinanzasCortesController, EvidenciaController],
  providers: [RutasService, CortesService, RutasCxcService],
  exports: [RutasService, CortesService],
})
export class RutasModule {}
