import { IsArray, IsIn, IsObject, IsOptional, IsString } from 'class-validator';
import { MODOS } from './assistente';

/** Alteracao parcial: so o que mudou. A conferencia fina e a de `assistente.ts`. */
export class AlterarAssistenteDto {
  @IsOptional()
  @IsIn(MODOS)
  modo?: string;

  @IsOptional()
  @IsObject()
  fatos?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  confirmacoes?: string[];
}
