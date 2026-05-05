import { IsString } from 'class-validator';

export class DriverAcceptDto {
  @IsString()
  driverId!: string;
}
