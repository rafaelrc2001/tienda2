import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { EstadoAlimentos } from '@prisma/client';
import { IsEnum, IsUUID, Matches } from 'class-validator';
import { RequiereSeccion } from '../auth/seccion.decorator';
import { SoloPersonal } from '../auth/solo-personal.decorator';
import { UsuarioActual } from '../auth/usuario-actual.decorator';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import { EntregaAlimentosDto, PedidosAlimentosService } from './pedidos-alimentos.service';

export class AvanzarEntregaAlimentosDto {
  @IsEnum(EstadoAlimentos, { message: 'El paso no es válido' })
  estado: EstadoAlimentos;
}

/**
 * Los dos parametros juntos: con `forbidNonWhitelisted`, validar solo la fecha
 * con `@Param()` rechazaria el `pedidoId` como campo de sobra.
 */
class EntregaParams {
  @IsUUID('all', { message: 'El pedido no es válido' })
  pedidoId: string;

  /** `2026-12-19`. */
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha no es válida' })
  fecha: string;
}

/**
 * Administracion -> Operaciones, bloque de Alimentos Preparados: preparar y
 * entregar cada dia de los pedidos de Alimentos anteriores a 20261222, que no
 * son un `Pedido` (no apartan inventario ni pasan por Rutas o Finanzas).
 *
 * Los nuevos ya son pedidos normales y salen en `admin/operaciones/pedidos`;
 * aqui solo quedan los viejos hasta que se entreguen. Cuando no quede ninguno
 * pendiente, este controlador y sus tablas se pueden retirar.
 */
@ApiTags('Administración · Operaciones')
@ApiBearerAuth()
@Controller('admin/operaciones/alimentos')
@RequiereSeccion('operaciones')
@SoloPersonal()
export class AdminAlimentosController {
  constructor(private readonly alimentos: PedidosAlimentosService) {}

  @Get()
  pendientes(): Promise<EntregaAlimentosDto[]> {
    return this.alimentos.pendientes();
  }

  @Patch(':pedidoId/:fecha/estado')
  avanzar(
    @Param() { pedidoId, fecha }: EntregaParams,
    @Body() dto: AvanzarEntregaAlimentosDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<EntregaAlimentosDto> {
    return this.alimentos.avanzar(pedidoId, fecha, dto.estado, usuario.nombre);
  }
}
