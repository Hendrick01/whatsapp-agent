import { MotivoPerda, StatusFunil } from '@prisma/client';
import {
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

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

  /** Orcamento (Lote 2): dia de retomar, `AAAA-MM-DD`; `null` limpa. */
  @IsOptional()
  @ValidateIf((_, valor) => valor !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  retomarEm?: string | null;

  /** Obrigatorio indo para PERDIDO (Lote 2). */
  @IsOptional()
  @IsEnum(MotivoPerda)
  motivoPerda?: MotivoPerda;
}
