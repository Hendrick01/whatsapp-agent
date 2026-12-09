import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsNumber,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class PainelDeMetricasDto {
  @IsOptional()
  @IsDateString()
  de?: string;

  @IsOptional()
  @IsDateString()
  ate?: string;
}

export class ResumoDoDiaDto {
  /**
   * `AAAA-MM-DD` no calendario da clinica, ou `hoje` (resolvido no fuso da
   * clinica, e nao no do navegador). Sem ele, o dia de ontem.
   */
  @IsOptional()
  @Matches(/^(\d{4}-\d{2}-\d{2}|hoje)$/)
  dia?: string;
}

export class InvestimentoDto {
  /** Null limpa o valor: campanha sem investimento informado nao calcula ROI. */
  @IsOptional()
  @Transform(({ value }) => (value === null ? null : Number(value)))
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999)
  investimento!: number | null;
}
