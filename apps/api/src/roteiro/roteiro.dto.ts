import { IsInt, IsObject, Min, ValidateIf } from 'class-validator';

/**
 * Versao sobre a qual a pessoa editou. `null` quando abriu o roteiro padrao,
 * sem nenhuma versao gravada.
 */
export class BaseDaEdicaoDto {
  @ValidateIf((dto: BaseDaEdicaoDto) => dto.base !== null)
  @IsInt()
  @Min(1)
  base!: number | null;
}

export class SalvarRoteiroDto extends BaseDaEdicaoDto {
  /**
   * `{ textos, servicos, rotuloLista }`. A forma completa e conferida no
   * servico, que sabe dizer qual campo esta errado e por que.
   */
  @IsObject()
  roteiro!: Record<string, unknown>;
}
