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

/** Telefone com DDD ou parte do nome de quem fez o pedido (Lote 11). */
export class BuscarTitularDto {
  @IsString()
  @MinLength(3, { message: 'Digite ao menos 3 letras do nome ou o telefone com DDD' })
  @MaxLength(80)
  busca!: string;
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
