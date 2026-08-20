import { CategoriaTemplate, StatusAprovacaoMeta } from '@prisma/client';
import {
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

/** Limite do corpo de template da Meta. */
const TEXTO_MAX = 1024;

export class CriarTemplateDto {
  /**
   * Nome interno, usado pelo codigo. Segue a mesma forma que a Meta exige no
   * cadastro (minusculas, digitos e underscore) para os dois nomes poderem ser
   * iguais quando a clinica quiser.
   */
  @IsString()
  @MinLength(3)
  @MaxLength(60)
  @Matches(/^[a-z0-9_]+$/, {
    message: 'Use apenas letras minusculas, numeros e underscore',
  })
  nome!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(TEXTO_MAX)
  texto!: string;

  @IsEnum(CategoriaTemplate)
  categoria!: CategoriaTemplate;

  /** Nome exato registrado na Meta, quando diferente do interno. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  metaTemplateName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  idioma?: string;
}

export class AtualizarTemplateDto {
  @IsOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(TEXTO_MAX)
  texto?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  metaTemplateName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  idioma?: string;

  /**
   * Situacao na Meta. Marcada a mao porque o cadastro e a aprovacao acontecem
   * no painel da Meta (ETP2) — aqui a clinica registra o que aconteceu la.
   */
  @IsOptional()
  @IsEnum(StatusAprovacaoMeta)
  status?: StatusAprovacaoMeta;

  @IsOptional()
  @IsEnum(CategoriaTemplate)
  categoria?: CategoriaTemplate;
}
