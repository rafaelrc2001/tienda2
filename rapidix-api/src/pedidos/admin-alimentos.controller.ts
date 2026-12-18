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
 * entregar cada dia de un pedido de Alimentos. Va en su propia ruta y no en
 * `admin/operaciones/pedidos` porque no es un `Pedido`: no aparta inventario
 * ni pasa por Rutas o Finanzas.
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
