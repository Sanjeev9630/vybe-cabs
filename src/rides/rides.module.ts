import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RideEntity } from './ride.entity';
import { RidesService } from './rides.service';
import { RidesController } from './rides.controller';
import { DriversModule } from '../drivers/drivers.module';

@Module({
  imports: [TypeOrmModule.forFeature([RideEntity]), DriversModule],
  providers: [RidesService],
  controllers: [RidesController],
})
export class RidesModule {}
