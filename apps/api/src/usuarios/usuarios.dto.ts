import { PapelUsuario } from '@prisma/client';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SENHA_MAX, SENHA_MIN } from '../auth/auth.dto';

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
}
