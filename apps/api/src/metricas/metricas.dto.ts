import { Transform } from 'class-transformer';
import { IsDateString, IsNumber, IsOptional, Max, Min } from 'class-validator';

export class PainelDeMetricasDto {
  @IsOptional()
  @IsDateString()
  de?: string;

  @IsOptional()
  @IsDateString()
  ate?: string;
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
