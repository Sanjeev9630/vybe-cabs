import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { RidesService } from './rides.service';
import { CreateRideDto } from './dto/create-ride.dto';
import { DriverAcceptDto } from './dto/driver-accept.dto';
import { SimulateAcceptanceDto } from './dto/simulate-acceptance.dto';

@Controller('rides')
export class RidesController {
  constructor(private readonly ridesService: RidesService) {}

  @Post()
  createRide(@Body() payload: CreateRideDto) {
    return this.ridesService.createRide(payload);
  }

  @Get(':rideId')
  getRide(@Param('rideId', ParseUUIDPipe) rideId: string) {
    return this.ridesService.getRide(rideId);
  }

  @Post(':rideId/accept')
  acceptRide(
    @Param('rideId', ParseUUIDPipe) rideId: string,
    @Body() payload: DriverAcceptDto,
  ) {
    return this.ridesService.acceptRide(rideId, payload.driverId);
  }

  @Post(':rideId/simulate-concurrent-accept')
  simulateConcurrentAccept(
    @Param('rideId', ParseUUIDPipe) rideId: string,
    @Body() payload: SimulateAcceptanceDto,
  ) {
    return this.ridesService.simulateConcurrentAccept(
      rideId,
      payload.driverIds,
      payload.delayMs,
    );
  }
}
