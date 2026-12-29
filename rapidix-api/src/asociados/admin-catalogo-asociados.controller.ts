import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiereSeccion } from '../auth/seccion.decorator';
import { UsuarioActual } from '../auth/usuario-actual.decorator';
import { UsuarioAutenticado } from '../auth/jwt-payload';
import {
  CatalogoAsociadosService,
  CategoriaPlataformaDto,
  ModeloFinancieroDto,
  ProductoAsociadosDto,
  VersionGananciaDto,
} from './catalogo-asociados.service';
import {
  ActualizarCategoriaPlataformaDto,
  ActualizarProductoAsociadosDto,
  CrearCategoriaPlataformaDto,
  CrearProductoAsociadosDto,
  SimularGananciaDto,
} from './dto/catalogo-asociados.dto';

/** Centro de Asociados -> catalogo general y ganancias (spec 05, seccion 4). */
@ApiTags('Administración · Centro de Asociados')
@ApiBearerAuth()
@Controller('admin/asociados')
@RequiereSeccion('asociados')
export class AdminCatalogoAsociadosController {
  constructor(private readonly catalogo: CatalogoAsociadosService) {}

  @Get('categorias')
  categorias(): Promise<CategoriaPlataformaDto[]> {
    return this.catalogo.categorias();
  }

  @Post('categorias')
  crearCategoria(
    @Body() dto: CrearCategoriaPlataformaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<CategoriaPlataformaDto[]> {
    return this.catalogo.crearCategoria(dto, usuario);
  }

  @Patch('categorias/:clave')
  actualizarCategoria(
    @Param('clave') clave: string,
    @Body() dto: ActualizarCategoriaPlataformaDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<CategoriaPlataformaDto[]> {
    return this.catalogo.actualizarCategoria(clave, dto, usuario);
  }

  @Get('modelos')
  modelos(): Promise<ModeloFinancieroDto[]> {
    return this.catalogo.modelos();
  }

  @Post('simular-ganancia')
  @HttpCode(HttpStatus.OK)
  simular(@Body() dto: SimularGananciaDto): Promise<{ ganancia: number }> {
    return this.catalogo.simular(dto);
  }

  @Get('productos')
  productos(): Promise<ProductoAsociadosDto[]> {
    return this.catalogo.productos();
  }

  @Post('productos')
  crearProducto(
    @Body() dto: CrearProductoAsociadosDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<ProductoAsociadosDto> {
    return this.catalogo.crearProducto(dto, usuario);
  }

  @Patch('productos/:id')
  actualizarProducto(
    @Param('id') id: string,
    @Body() dto: ActualizarProductoAsociadosDto,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<ProductoAsociadosDto> {
    return this.catalogo.actualizarProducto(id, dto, usuario);
  }

  @Get('productos/:id/historial')
  historial(@Param('id') id: string): Promise<VersionGananciaDto[]> {
    return this.catalogo.historial(id);
  }
}
