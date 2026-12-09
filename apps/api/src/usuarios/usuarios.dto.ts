import { PapelUsuario } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SENHA_MAX, SENHA_MIN } from '../auth/auth.dto';
import { UNIDADES_POR_CLINICA } from '../unidades/unidade';

export class CriarUsuarioDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nome!: string;

  @IsEmail({}, { message: 'E-mail invalido' })
  email!: string;

  @IsString()
  @MinLength(SENHA_MIN, {
    message: `A senha precisa de pelo menos ${SENHA_MIN} caracteres`,
  })
  @MaxLength(SENHA_MAX)
  senha!: string;

  @IsEnum(PapelUsuario, { message: 'Papel invalido' })
  papel!: PapelUsuario;

  /** Unidades que a pessoa atende (Lote 5). Vazio ou ausente = todas. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(UNIDADES_POR_CLINICA * 2)
  @IsUUID('all', { each: true, message: 'Unidade invalida' })
  unidadeIds?: string[];
}

export class AtualizarUsuarioDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nome?: string;

  @IsOptional()
  @IsEnum(PapelUsuario, { message: 'Papel invalido' })
  papel?: PapelUsuario;

  @IsOptional()
  @IsBoolean()
  ativo?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(UNIDADES_POR_CLINICA * 2)
  @IsUUID('all', { each: true, message: 'Unidade invalida' })
  unidadeIds?: string[];
}
