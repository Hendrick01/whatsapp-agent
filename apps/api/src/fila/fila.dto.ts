import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class TransferirConversaDto {
  /** Atendente que passa a responder pela conversa. */
  @IsUUID()
  paraUsuarioId!: string;
}

export class LiberarConversaDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  motivo?: string;
}

export class PresencaDto {
  /** Atendente disponivel para receber novas conversas (ETP9). */
  @IsBoolean()
  online!: boolean;
}
