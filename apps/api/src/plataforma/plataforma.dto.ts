import { ModeloDoRoteiro } from '@prisma/client';
import {
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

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
