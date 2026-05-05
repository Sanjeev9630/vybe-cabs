import { IsArray, IsInt, IsString, Min } from 'class-validator';

export class SimulateAcceptanceDto {
  @IsArray()
  @IsString({ each: true })
  driverIds!: string[];

  @IsInt()
  @Min(0)
  delayMs!: number;
}
