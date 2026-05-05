import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { DriverEntity } from './driver.entity';
import { UpsertDriverDto } from './dto/upsert-driver.dto';
import { RedisService } from '../redis/redis.service';

@Injectable()
export class DriversService {
  private static readonly DRIVER_GEO_KEY = 'drivers:geo';

  constructor(
    @InjectRepository(DriverEntity)
    private readonly driverRepository: Repository<DriverEntity>,
    private readonly redisService: RedisService,
  ) {}

  async upsertDriver(payload: UpsertDriverDto): Promise<DriverEntity> {
    const driver = payload.id
      ? await this.driverRepository.preload(payload)
      : this.driverRepository.create(payload);

    if (payload.id && !driver) {
      throw new NotFoundException(`Driver ${payload.id} not found`);
    }

    const saved = await this.driverRepository.save(driver as DriverEntity);
    await this.syncDriverToRedis(saved);
    return saved;
  }

  async syncDriverToRedis(driver: DriverEntity): Promise<void> {
    const redis = this.redisService.client;

    await redis.geoadd(
      DriversService.DRIVER_GEO_KEY,
      driver.longitude,
      driver.latitude,
      driver.id,
    );

    await redis.hset(`driver:${driver.id}`, {
      availability: driver.isAvailable ? 'AVAILABLE' : 'BUSY',
      latitude: String(driver.latitude),
      longitude: String(driver.longitude),
      name: driver.name,
    });
  }

  async setDriverBusyState(driverId: string, isAvailable: boolean): Promise<void> {
    await this.driverRepository.update(driverId, { isAvailable });
    await this.redisService.client.hset(`driver:${driverId}`, {
      availability: isAvailable ? 'AVAILABLE' : 'BUSY',
    });
  }

  async findByIds(ids: string[]): Promise<DriverEntity[]> {
    if (!ids.length) {
      return [];
    }

    return this.driverRepository.findBy({ id: In(ids) });
  }
}
