import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ENDERECO_MAXIMO, NOME_MAXIMO } from './unidade';

// Os limites finos (24 caracteres do titulo da lista, formato do codigo) sao
// conferidos no servico, depois de aparar e normalizar; aqui so o teto, para
// nao processar texto gigante. Null em endereco e coordenadas apaga o valor.

export class CriarUnidadeDto {
  @IsString()
  @MaxLength(NOME_MAXIMO + 20)
  nome!: string;

  @IsString()
  @MaxLength(60)
  codigo!: string;

  @IsOptional()
  @IsString()
  @MaxLength(ENDERECO_MAXIMO + 20)
  endereco?: string | null;

  @IsOptional()
  @IsNumber()
  latitude?: number | null;

  @IsOptional()
  @IsNumber()
  longitude?: number | null;
}

export class AtualizarUnidadeDto {
  @IsOptional()
  @IsString()
  @MaxLength(NOME_MAXIMO + 20)
  nome?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  codigo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(ENDERECO_MAXIMO + 20)
  endereco?: string | null;

  @IsOptional()
  @IsNumber()
  latitude?: number | null;

  @IsOptional()
  @IsNumber()
  longitude?: number | null;

  @IsOptional()
  @IsBoolean()
  ativa?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  ordem?: number;
}
