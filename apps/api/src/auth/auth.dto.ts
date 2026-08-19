import {
  IsEmail,
  IsNotEmpty,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export const SENHA_MIN = 8;
export const SENHA_MAX = 72; // limite do bcrypt

export class LoginDto {
  @IsEmail({}, { message: 'E-mail invalido' })
  email!: string;

  @IsString()
  @IsNotEmpty({ message: 'Informe a senha' })
  senha!: string;
}

export class SegundoFatorDto {
  @IsString()
  @IsNotEmpty()
  desafio!: string;

  @IsString()
  @IsNotEmpty({ message: 'Informe o codigo' })
  codigo!: string;
}

export class CodigoDoAppDto {
  @IsString()
  @IsNotEmpty({ message: 'Informe o codigo do aplicativo' })
  codigo!: string;
}

export class SenhaAtualDto {
  @IsString()
  @IsNotEmpty()
  senha!: string;
}

export class AlterarSenhaDto {
  @IsString()
  @IsNotEmpty()
  senhaAtual!: string;

  @IsString()
  @MinLength(SENHA_MIN, {
    message: `A nova senha precisa de pelo menos ${SENHA_MIN} caracteres`,
  })
  @MaxLength(SENHA_MAX)
  novaSenha!: string;
}
