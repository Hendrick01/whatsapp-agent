import { Transform } from 'class-transformer';
import {
  IsBooleanString,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { LIMITE_MAXIMO } from './auditoria.service';

export class ConsultaAuditoriaDto {
  @IsOptional()
  @IsISO8601()
  de?: string;

  @IsOptional()
  @IsISO8601()
  ate?: string;

  @IsOptional()
  @IsUUID()
  usuarioId?: string;

  @IsOptional()
  @IsString()
  recurso?: string;

  @IsOptional()
  @IsString()
  recursoId?: string;

  @IsOptional()
  @IsBooleanString()
  apenasManutencao?: string;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(LIMITE_MAXIMO)
  limite?: number;
}
