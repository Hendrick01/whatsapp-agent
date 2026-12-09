import {
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class AtualizarClinicaDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nome?: string;

  /**
   * Fuso IANA (`America/Sao_Paulo`). O formato basico e conferido aqui; se o
   * runtime reconhece mesmo o fuso, quem confere e o servico.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z_]+\/[A-Za-z_+-]+$/, {
    message: 'Use um fuso no formato Area/Cidade, como America/Sao_Paulo',
  })
  fusoHorario?: string;

  /**
   * `{ "1": [{ "inicio": "08:00", "fim": "12:00" }, ...], ... }`, com 1 =
   * segunda e 7 = domingo. A forma completa e validada no servico, que sabe
   * recusar sobreposicao e fim antes do inicio.
   */
  @IsOptional()
  @IsObject()
  horarioAtendimento?: Record<string, unknown>;

  /**
   * `{ nacionais, carnaval, corpusChristi, fechada: ["12-24"], abre: [] }`
   * (Lote 1). Datas em MM-DD (todo ano) ou AAAA-MM-DD (uma vez); a forma
   * completa e validada no servico.
   */
  @IsOptional()
  @IsObject()
  feriados?: Record<string, unknown>;

  /**
   * Chaves liga/desliga (Lote 2), parcial: `{ "automacoes": false }`. So
   * ADMIN; chaves e valores sao conferidos no servico.
   */
  @IsOptional()
  @IsObject()
  recursos?: Record<string, unknown>;

  /** Só ADMIN altera — ver a nota de permissao no ClinicaService. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  metaPhoneNumberId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  metaWabaId?: string;
}
