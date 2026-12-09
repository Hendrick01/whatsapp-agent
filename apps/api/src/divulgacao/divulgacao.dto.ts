import { IsString, MaxLength } from 'class-validator';

export class GerarQrDto {
  @IsString()
  @MaxLength(1000)
  url!: string;
}
