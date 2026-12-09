import {
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { NOMES_DOS_TIPOS } from './conhecimento';

/**
 * Criacao e edicao usam o mesmo corpo; o que e obrigatorio na criacao, e os
 * limites de tamanho, ficam em `problemaNoConhecimento`.
 */
export class ConhecimentoDto {
  @IsOptional()
  @IsIn(NOMES_DOS_TIPOS)
  tipo?: string;

  @IsOptional()
  @IsString()
  titulo?: string;

  @IsOptional()
  @IsString()
  conteudo?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  palavrasChave?: string[];

  @IsOptional()
  @IsBoolean()
  ativo?: boolean;

  @IsOptional()
  @IsBoolean()
  respondeSozinha?: boolean;

  /** Só na criação: a sugestão cuja resposta da equipe virou este item. */
  @IsOptional()
  @IsUUID()
  sugestaoId?: string;
}
