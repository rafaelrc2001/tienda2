import { Type } from 'class-transformer';
import { BaseCalculo, TipoGanancia, UnidadCalculo } from '@prisma/client';
import {
  IsBoolean,
  IsDefined,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

/** Tope de NUMERIC(12,2): pasarlo seria un 500 de la base en vez de un 400. */
const MAX_IMPORTE = 9_999_999_999;

export class ComisionPlataformaDto {
  @IsEnum(TipoGanancia, { message: 'Elige porcentaje o monto fijo' })
  tipo: TipoGanancia;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'La comisión admite máximo 2 decimales' })
  @Min(0, { message: 'La comisión no puede ser negativa' })
  @Max(MAX_IMPORTE)
  valor: number;
}

/** Las condiciones comerciales completas: se mandan enteras, no por campo. */
export class GananciaDto {
  @IsEnum(TipoGanancia, { message: 'Elige porcentaje o monto fijo' })
  tipo: TipoGanancia;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'La ganancia es un número con máximo 2 decimales' })
  @Min(0, { message: 'La ganancia no puede ser negativa' })
  @Max(MAX_IMPORTE)
  valor: number;

  /** Obligatoria con PORCENTAJE (lo exige el servicio); con MONTO se descarta. */
  @IsOptional()
  @IsEnum(BaseCalculo, { message: 'La base de cálculo no es válida' })
  base?: BaseCalculo;

  @IsEnum(UnidadCalculo, { message: 'Elige la unidad de cálculo' })
  unidad: UnidadCalculo;

  @IsString({ message: 'Elige el modelo financiero' })
  @MaxLength(40)
  modelo: string;

  /** Sin mandarla, la plataforma no cobra comision. */
  @IsOptional()
  @ValidateNested()
  @Type(() => ComisionPlataformaDto)
  comisionPlataforma?: ComisionPlataformaDto;
}

/**
 * Lo opcional tanto al crear como al editar. Nombre, categoria y ganancia van
 * en cada DTO y no aqui: `@IsOptional` se hereda, y el alta los dejaria pasar.
 */
class ProductoAsociadosBaseDto {
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'La descripción admite máximo 200 caracteres' })
  descripcion?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El precio admite máximo 2 decimales' })
  @Min(0)
  @Max(MAX_IMPORTE)
  precioVenta?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'El costo admite máximo 2 decimales' })
  @Min(0)
  @Max(MAX_IMPORTE)
  costoBase?: number;

  @IsOptional()
  @IsBoolean()
  requiereInventario?: boolean;

  @IsOptional()
  @IsBoolean()
  permiteAsignacion?: boolean;

  @IsOptional()
  @IsBoolean()
  requiereFondeo?: boolean;

  @IsOptional()
  @IsBoolean()
  activo?: boolean;
}

/**
 * Lo que se edita desde el Centro de Asociados. La ficha (nombre, categoria,
 * descripcion, precio y costo) solo la aceptan los productos de servicio.
 */
export class ActualizarProductoAsociadosDto extends ProductoAsociadosBaseDto {
  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'El nombre es obligatorio' })
  @MaxLength(120)
  nombre?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  categoria?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => GananciaDto)
  ganancia?: GananciaDto;
}

/** Alta de un producto de servicio. Nombre, categoria y ganancia son obligatorios. */
export class CrearProductoAsociadosDto extends ProductoAsociadosBaseDto {
  @IsString()
  @MinLength(2, { message: 'El nombre es obligatorio' })
  @MaxLength(120)
  nombre: string;

  /** Clave de la categoria de la plataforma. */
  @IsString({ message: 'Elige la categoría' })
  @MaxLength(60)
  categoria: string;

  @IsDefined({ message: 'Define cuánto gana el asociado' })
  @ValidateNested()
  @Type(() => GananciaDto)
  ganancia: GananciaDto;
}

export class CrearCategoriaPlataformaDto {
  @IsString()
  @MinLength(2, { message: 'El nombre es obligatorio' })
  @MaxLength(60)
  nombre: string;

  @IsOptional()
  @IsBoolean()
  requiereInventario?: boolean;

  @IsOptional()
  @IsBoolean()
  permiteAsignacion?: boolean;

  @IsOptional()
  @IsBoolean()
  requiereFondeo?: boolean;
}

export class ActualizarCategoriaPlataformaDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(99)
  orden?: number;

  @IsOptional()
  @IsBoolean()
  requiereInventario?: boolean;

  @IsOptional()
  @IsBoolean()
  permiteAsignacion?: boolean;

  @IsOptional()
  @IsBoolean()
  requiereFondeo?: boolean;

  @IsOptional()
  @IsBoolean()
  activa?: boolean;
}

/** Simulador: cuanto ganaria el asociado, sin guardar nada. */
export class SimularGananciaDto {
  @IsDefined({ message: 'Define cuánto gana el asociado' })
  @ValidateNested()
  @Type(() => GananciaDto)
  ganancia: GananciaDto;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_IMPORTE)
  importe: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 15 })
  @Min(0)
  @Max(MAX_IMPORTE)
  precioVenta?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_IMPORTE)
  costoBase?: number;

  @Type(() => Number)
  @IsInt({ message: 'Las unidades son un número entero' })
  @Min(1)
  @Max(100000)
  unidades: number;
}
