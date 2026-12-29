import { Module } from '@nestjs/common';
import { AdminAsociadosController } from './admin-asociados.controller';
import { AdminAsociadosService } from './admin-asociados.service';
import { AdminCatalogoAsociadosController } from './admin-catalogo-asociados.controller';
import { AsociadoController, AuthAsociadoController } from './asociados.controller';
import { AsociadosService } from './asociados.service';
import { AuditoriaAsociadosService } from './auditoria.service';
import { CatalogoAsociadosService } from './catalogo-asociados.service';
import { AdminCuentaAsociadoController, CuentaAsociadoController } from './cuenta.controller';
import { CuentaAsociadosService } from './cuenta-asociados.service';
import { InventarioAsociadosService } from './inventario-asociados.service';
import { LibroAsociadosService } from './libro-asociados.service';
import { MotorAsignacionService } from './motor-asignacion.service';
import { MotorFinancieroService } from './motor-financiero.service';
import { OrdenesAsociadosService } from './ordenes-asociados.service';
import { AdminOrdenesController, OrdenesAsociadoController } from './ordenes.controller';
import { ReportesAsociadosService } from './reportes-asociados.service';
import { AdminReportesAsociadosController } from './reportes.controller';
import { ReservasAsociadosService } from './reservas-asociados.service';
import { TesoreriaAsociadosService } from './tesoreria-asociados.service';
import { AdminSolicitudesController, SolicitudesAsociadoController } from './tesoreria.controller';

/** Centro de Asociados (specs/05-centro-de-asociados.md). */
@Module({
  controllers: [
    AuthAsociadoController,
    AsociadoController,
    OrdenesAsociadoController,
    AdminOrdenesController,
    AdminCatalogoAsociadosController,
    CuentaAsociadoController,
    AdminCuentaAsociadoController,
    SolicitudesAsociadoController,
    AdminSolicitudesController,
    AdminReportesAsociadosController,
    AdminAsociadosController,
  ],
  providers: [
    CatalogoAsociadosService,
    AsociadosService,
    AdminAsociadosService,
    InventarioAsociadosService,
    ReservasAsociadosService,
    MotorAsignacionService,
    OrdenesAsociadosService,
    LibroAsociadosService,
    MotorFinancieroService,
    CuentaAsociadosService,
    TesoreriaAsociadosService,
    ReportesAsociadosService,
    AuditoriaAsociadosService,
  ],
  // Catalogo y Pedidos le preguntan al motor; al reves no, para no hacer un ciclo.
  exports: [
    CatalogoAsociadosService,
    AsociadosService,
    InventarioAsociadosService,
    MotorAsignacionService,
  ],
})
export class AsociadosModule {}
