import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RideEntity } from './ride.entity';
import { CreateRideDto } from './dto/create-ride.dto';
import { RideStatus } from './ride-status.enum';
import { RedisService } from '../redis/redis.service';
import { DriversService } from '../drivers/drivers.service';

type AcceptOutcome = {
  outcome: string;
  assignedDriverId?: string;
};

@Injectable()
export class RidesService {
  private static readonly DRIVER_GEO_KEY = 'drivers:geo';
  private static readonly SEARCH_RADIUS_KM = 5;
  private static readonly BATCH_SIZE = 3;
  private static readonly RESPONSE_WINDOW_MS = 10_000;
  private static readonly ACCEPT_TTL_SECONDS = 300;

  private readonly logger = new Logger(RidesService.name);
  private readonly acceptLua = `
local rideStateKey = KEYS[1]
local notifiedSetKey = KEYS[2]
local driverStateKey = KEYS[3]
local idempotencyKey = KEYS[4]

local driverId = ARGV[1]
local assignedAt = ARGV[2]
local ttlSeconds = ARGV[3]

local previous = redis.call('GET', idempotencyKey)
if previous then
  return previous
end

local status = redis.call('HGET', rideStateKey, 'status')
if status ~= 'SEARCHING' then
  local result = 'REJECTED_RIDE_NOT_SEARCHING'
  redis.call('SET', idempotencyKey, result, 'EX', ttlSeconds)
  return result
end

if redis.call('SISMEMBER', notifiedSetKey, driverId) == 0 then
  local result = 'REJECTED_DRIVER_NOT_NOTIFIED'
  redis.call('SET', idempotencyKey, result, 'EX', ttlSeconds)
  return result
end

local existingAssignee = redis.call('HGET', rideStateKey, 'assignedDriverId')
if existingAssignee and existingAssignee ~= '' then
  local result = 'REJECTED_ALREADY_ASSIGNED:' .. existingAssignee
  redis.call('SET', idempotencyKey, result, 'EX', ttlSeconds)
  return result
end

redis.call('HSET', rideStateKey, 'status', 'ASSIGNED', 'assignedDriverId', driverId, 'assignedAt', assignedAt)
redis.call('HSET', driverStateKey, 'availability', 'BUSY')
local result = 'ACCEPTED'
redis.call('SET', idempotencyKey, result, 'EX', ttlSeconds)
return result
`;

  constructor(
    @InjectRepository(RideEntity)
    private readonly rideRepository: Repository<RideEntity>,
    private readonly redisService: RedisService,
    private readonly driversService: DriversService,
  ) {}

  async createRide(payload: CreateRideDto): Promise<RideEntity> {
    const ride = this.rideRepository.create({
      ...payload,
      status: RideStatus.REQUESTED,
      assignedDriverId: null,
      assignedAt: null,
      notifiedRound: 0,
    });

    const saved = await this.rideRepository.save(ride);
    await this.redisService.client.hset(this.rideStateKey(saved.id), {
      status: RideStatus.REQUESTED,
      assignedDriverId: '',
      notifiedRound: '0',
    });

    await this.searchAndNotify(saved.id, 1);
    return this.findRideOrFail(saved.id);
  }

  async getRide(rideId: string): Promise<RideEntity> {
    return this.findRideOrFail(rideId);
  }

  async acceptRide(rideId: string, driverId: string): Promise<AcceptOutcome> {
    const redis = this.redisService.client;
    const now = new Date().toISOString();
    const rawResult = (await redis.eval(
      this.acceptLua,
      4,
      this.rideStateKey(rideId),
      this.notifiedSetKey(rideId),
      this.driverStateKey(driverId),
      this.acceptIdempotencyKey(rideId, driverId),
      driverId,
      now,
      String(RidesService.ACCEPT_TTL_SECONDS),
    )) as string;

    if (rawResult === 'ACCEPTED') {
      await this.rideRepository.update(rideId, {
        status: RideStatus.ASSIGNED,
        assignedDriverId: driverId,
        assignedAt: new Date(now),
      });
      await this.driversService.setDriverBusyState(driverId, false);
      return { outcome: rawResult, assignedDriverId: driverId };
    }

    if (rawResult.startsWith('REJECTED_ALREADY_ASSIGNED:')) {
      const assignedDriverId = rawResult.split(':')[1];
      return { outcome: 'REJECTED_ALREADY_ASSIGNED', assignedDriverId };
    }

    return { outcome: rawResult };
  }

  async simulateConcurrentAccept(
    rideId: string,
    driverIds: string[],
    delayMs: number,
  ): Promise<AcceptOutcome[]> {
    const tasks = driverIds.map(
      (driverId) =>
        new Promise<AcceptOutcome>((resolve) => {
          setTimeout(async () => {
            resolve(await this.acceptRide(rideId, driverId));
          }, delayMs);
        }),
    );

    return Promise.all(tasks);
  }

  private async searchAndNotify(rideId: string, round: number): Promise<void> {
    const ride = await this.findRideOrFail(rideId);
    if (ride.status === RideStatus.ASSIGNED || ride.status === RideStatus.TIMEOUT) {
      return;
    }

    const redis = this.redisService.client;
    const rawCandidates = (await redis.call(
      'GEOSEARCH',
      RidesService.DRIVER_GEO_KEY,
      'FROMLONLAT',
      String(ride.pickupLongitude),
      String(ride.pickupLatitude),
      'BYRADIUS',
      String(RidesService.SEARCH_RADIUS_KM),
      'km',
      'ASC',
      'COUNT',
      '25',
    )) as string[];

    const attemptedKey = this.attemptedSetKey(rideId);
    const unattempted: string[] = [];
    for (const driverId of rawCandidates) {
      const alreadyAttempted = await redis.sismember(attemptedKey, driverId);
      if (!alreadyAttempted) {
        const availability = await redis.hget(this.driverStateKey(driverId), 'availability');
        if (availability === 'AVAILABLE') {
          unattempted.push(driverId);
        }
      }
    }

    const selected = unattempted.slice(0, RidesService.BATCH_SIZE);
    if (!selected.length) {
      await this.markTimedOut(rideId);
      return;
    }

    await redis.del(this.notifiedSetKey(rideId));
    await redis.sadd(attemptedKey, ...selected);
    await redis.sadd(this.notifiedSetKey(rideId), ...selected);
    await redis.hset(this.rideStateKey(rideId), {
      status: RideStatus.SEARCHING,
      notifiedRound: String(round),
    });

    await this.rideRepository.update(rideId, {
      status: RideStatus.SEARCHING,
      notifiedRound: round,
    });

    setTimeout(() => {
      void this.handleRoundTimeout(rideId, round);
    }, RidesService.RESPONSE_WINDOW_MS);
  }

  private async handleRoundTimeout(rideId: string, round: number): Promise<void> {
    const redis = this.redisService.client;
    const state = await redis.hgetall(this.rideStateKey(rideId));
    if (!state.status || state.status !== RideStatus.SEARCHING) {
      return;
    }

    if ((state.notifiedRound ?? '') !== String(round)) {
      return;
    }

    this.logger.log(`Ride ${rideId} round ${round} timed out. Retrying next batch.`);
    await this.searchAndNotify(rideId, round + 1);
  }

  private async markTimedOut(rideId: string): Promise<void> {
    await this.rideRepository.update(rideId, {
      status: RideStatus.TIMEOUT,
    });

    await this.redisService.client.hset(this.rideStateKey(rideId), {
      status: RideStatus.TIMEOUT,
    });
  }

  private async findRideOrFail(rideId: string): Promise<RideEntity> {
    const ride = await this.rideRepository.findOne({ where: { id: rideId } });
    if (!ride) {
      throw new NotFoundException(`Ride ${rideId} not found`);
    }

    return ride;
  }

  private rideStateKey(rideId: string): string {
    return `ride:${rideId}:state`;
  }

  private notifiedSetKey(rideId: string): string {
    return `ride:${rideId}:notified`;
  }

  private attemptedSetKey(rideId: string): string {
    return `ride:${rideId}:attempted`;
  }

  private driverStateKey(driverId: string): string {
    return `driver:${driverId}`;
  }

  private acceptIdempotencyKey(rideId: string, driverId: string): string {
    return `ride:${rideId}:accept:${driverId}`;
  }
}
