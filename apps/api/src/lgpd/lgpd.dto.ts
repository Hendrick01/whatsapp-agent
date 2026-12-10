import {
  IsInt,
  IsNotEmpty,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class EsquecerClienteDto {
  /**
   * Obrigatorio: a trilha da ETP15 precisa registrar por que o dado foi apagado.
   * Um campo livre e pouco, mas e a diferenca entre "alguem apagou" e "apagado a
   * pedido do titular por telefone em 19/08".
   */
  @IsString()
  @MinLength(5, { message: 'Descreva o motivo da exclusao' })
  @MaxLength(300)
  motivo!: string;
}

/** Copia dos dados a pedido do titular (Lote 11): auditada com o motivo. */
export class ExportarDadosDto {
  @IsString()
  @MinLength(5, { message: 'Descreva o pedido: quem pediu, por onde e quando' })
  @MaxLength(300)
  motivo!: string;
}

export class ConcederManutencaoDto {
  @IsString()
  @MinLength(5, { message: 'Descreva o motivo do acesso' })
  @MaxLength(300)
  motivo!: string;

  @IsInt()
  @Min(1)
  horas!: number;
}

export class IdDto {
  @IsString()
  @IsNotEmpty()
  id!: string;
}
