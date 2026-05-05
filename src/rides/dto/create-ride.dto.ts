import { IsLatitude, IsLongitude, IsString } from 'class-validator';

export class CreateRideDto {
  @IsString()
  riderId!: string;

  @IsLatitude()
  pickupLatitude!: number;

  @IsLongitude()
  pickupLongitude!: number;
}
