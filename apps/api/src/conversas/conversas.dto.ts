import { Transform } from 'class-transformer';
import {
  IsBooleanString,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class ListarConversasDto {
  /** "true" mostra so o que esta na minha mao. */
  @IsOptional()
  @IsBooleanString()
  apenasMinhas?: string;

  @IsOptional()
  @IsBooleanString()
  incluirEncerradas?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  busca?: string;
}

export class ListarMensagensDto {
  /** Pagina para tras a partir deste instante (scroll do historico). */
  @IsOptional()
  @IsDateString()
  antesDe?: string;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(200)
  limite?: number;
}

export class ResponderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4096)
  texto!: string;
}

export class AtualizarClienteDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  nome?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  observacoes?: string;
}
