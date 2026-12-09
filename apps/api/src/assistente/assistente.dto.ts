import {
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { MODOS } from './assistente';

/** Alteracao parcial: so o que mudou. A conferencia fina e a de `assistente.ts`. */
export class AlterarAssistenteDto {
  @IsOptional()
  @IsIn(MODOS)
  modo?: string;

  /** Lote 6: o que a empresa faz e o tom da secretária. */
  @IsOptional()
  @IsObject()
  perfil?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  fatos?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  confirmacoes?: string[];
}

/** Lote 6: a pergunta de teste do painel. */
export class TesteDaSecretariaDto {
  @IsString()
  @MaxLength(2000)
  pergunta!: string;
}
