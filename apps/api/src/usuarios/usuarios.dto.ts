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
import { UNIDADES_POR_CLINICA } from '../unidades/unidade';

/**
 * Sem senha no corpo (Lote 15): quem cadastra nao escolhe a senha de ninguem.
 * O servidor gera uma provisoria, como no reset.
 */
export class CriarUsuarioDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nome!: string;

  @IsEmail({}, { message: 'E-mail inválido' })
  email!: string;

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

  /** E com ele que a pessoa entra (Lote 16): trocar nao mexe na senha. */
  @IsOptional()
  @IsEmail({}, { message: 'E-mail inválido' })
  email?: string;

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
