import { ModeloDoRoteiro } from '@prisma/client';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { FORMATO_DO_MES } from './uso';

/** Ids da Meta sao so digitos. */
const ID_DA_META = /^\d{5,30}$/;

/**
 * WhatsApp da empresa (Lote 8). Campo ausente nao muda; `null` desliga. O
 * token so entra: para tirar, `removerToken`, e a empresa volta a usar o da
 * plataforma.
 */
/** Mes do uso e custo (Lote 9). Ausente = mes corrente em Sao Paulo. */
export class UsoDoMesDto {
  @IsOptional()
  @Matches(FORMATO_DO_MES, { message: 'Mês no formato AAAA-MM' })
  mes?: string;
}

/** Ativar ou desativar uma empresa (Lote 8). */
export class SituacaoDaEmpresaDto {
  @IsBoolean()
  ativa!: boolean;
}

export class WhatsappDaEmpresaDto {
  @IsOptional()
  @IsString()
  @Matches(ID_DA_META, { message: 'O phone number id tem só números' })
  phoneNumberId?: string | null;

  @IsOptional()
  @IsString()
  @Matches(ID_DA_META, { message: 'O WABA id tem só números' })
  wabaId?: string | null;

  @IsOptional()
  @IsString()
  @MinLength(20, { message: 'Token curto demais: cole o token inteiro' })
  @MaxLength(2000)
  @Matches(/^\S+$/, { message: 'O token não tem espaços' })
  accessToken?: string;

  @IsOptional()
  @IsBoolean()
  removerToken?: boolean;
}

export class NovaEmpresaDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nome!: string;

  /** Endereco curto da empresa. Sem ele, sai do nome. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, {
    message: 'Use só letras minúsculas, números e hífen no endereço',
  })
  slug?: string;

  /** Roteiro padrao do bot (Lote 7). Sem ele, o geral. */
  @IsOptional()
  @IsEnum(ModeloDoRoteiro, { message: 'Modelo de roteiro inválido' })
  modeloDoRoteiro?: ModeloDoRoteiro;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  adminNome!: string;

  @IsEmail({}, { message: 'E-mail invalido' })
  adminEmail!: string;
}
