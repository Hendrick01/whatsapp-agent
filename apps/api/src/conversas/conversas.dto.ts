import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsBooleanString,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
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

  /** Sugestao do assistente que o atendente usou (Lote 3). */
  @IsOptional()
  @IsUUID()
  sugestaoId?: string;
}

/** Campos de texto do upload de midia (Lote 2). O arquivo vem em `arquivo`. */
export class ResponderComMidiaDto {
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  legenda?: string;
}

export class EnviarTemplateDto {
  @IsUUID()
  templateId!: string;

  /**
   * Valores dos placeholders, na ordem de {{1}}, {{2}}... A quantidade e
   * conferida contra o texto do template no servico: mandar a mais ou a menos
   * so daria erro do lado da Meta, e sem dizer qual campo.
   */
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  parametros!: string[];
}

export class AtualizarClienteDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  nome?: string;

  /** Cidade do paciente, que alimenta o "leads por cidade" da ETP12. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  cidade?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  observacoes?: string;

  /**
   * Consentimento LGPD registrado a mao (ETP15). Existe para o caso em que o bot
   * escalou sem obter o aceite (tres respostas fora dos botoes): o atendente
   * explica por escrito e marca aqui. So `true` — retirar consentimento e um
   * pedido de exclusao, e esse caminho e o `DELETE /api/lgpd/clientes/:id`.
   */
  @IsOptional()
  @IsBoolean()
  consentimento?: boolean;
}
