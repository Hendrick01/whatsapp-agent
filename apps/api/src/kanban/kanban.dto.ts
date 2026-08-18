import { StatusFunil } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class QuadroDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  busca?: string;
}

export class MoverCartaoDto {
  /** Coluna de destino — os valores sao os da ETP7. */
  @IsEnum(StatusFunil)
  statusFunil!: StatusFunil;
}
