import { Body, Controller, Post } from '@nestjs/common';
import { DriversService } from './drivers.service';
import { UpsertDriverDto } from './dto/upsert-driver.dto';

@Controller('drivers')
export class DriversController {
  constructor(private readonly driversService: DriversService) {}

  @Post()
  upsertDriver(@Body() payload: UpsertDriverDto) {
    return this.driversService.upsertDriver(payload);
  }
}
