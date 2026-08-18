import { StatusAgendamento } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsBooleanString,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class ListarAgendaDto {
  @IsOptional()
  @IsDateString()
  de?: string;

  @IsOptional()
  @IsDateString()
  ate?: string;

  @IsOptional()
  @IsUUID()
  dentistaId?: string;

  @IsOptional()
  @IsUUID()
  clienteId?: string;

  @IsOptional()
  @IsEnum(StatusAgendamento)
  status?: StatusAgendamento;
}

export class CriarAgendamentoDto {
  @IsUUID()
  clienteId!: string;

  @IsDateString()
  inicioEm!: string;

  @IsOptional()
  @IsUUID()
  dentistaId?: string;

  @IsOptional()
  @IsUUID()
  conversaId?: string;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(5)
  @Max(480)
  duracaoMinutos?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  procedimento?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  observacao?: string;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(999999)
  valor?: number;
}

export class ReagendarDto {
  @IsOptional()
  @IsDateString()
  inicioEm?: string;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(5)
  @Max(480)
  duracaoMinutos?: number;

  @IsOptional()
  @IsUUID()
  dentistaId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  procedimento?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  observacao?: string;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(999999)
  valor?: number;
}

export class RegistrarStatusDto {
  @IsEnum(StatusAgendamento)
  status!: StatusAgendamento;
}

export class ListarDentistasDto {
  @IsOptional()
  @IsBooleanString()
  incluirInativos?: string;
}

export class CriarDentistaDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nome!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  especialidade?: string;

  /** Liga o dentista a um usuario com papel DENTISTA, quando ele usa o painel. */
  @IsOptional()
  @IsUUID()
  usuarioId?: string;
}

export class AtualizarDentistaDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nome?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  especialidade?: string;

  @IsOptional()
  @IsBoolean()
  ativo?: boolean;
}
