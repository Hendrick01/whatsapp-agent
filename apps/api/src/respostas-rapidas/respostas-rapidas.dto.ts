import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ATALHO_MAXIMO, TEXTO_MAXIMO } from './atalho';

// O formato do atalho e conferido no servico, depois de normalizado ("/Pix"
// vira "pix"); aqui so o teto, para nao processar texto gigante.

export class CriarRespostaRapidaDto {
  @IsString()
  @MaxLength(ATALHO_MAXIMO + 1)
  atalho!: string;

  @IsString()
  @MaxLength(TEXTO_MAXIMO + 100)
  texto!: string;
}

export class AtualizarRespostaRapidaDto {
  @IsOptional()
  @IsString()
  @MaxLength(ATALHO_MAXIMO + 1)
  atalho?: string;

  @IsOptional()
  @IsString()
  @MaxLength(TEXTO_MAXIMO + 100)
  texto?: string;
}
