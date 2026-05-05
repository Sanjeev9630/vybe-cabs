# Real-Time Driver Allocation System (NestJS)

This project implements a backend simulation of a ride-hailing driver allocation workflow with focus on high-concurrency correctness.

## Tech Stack

- NestJS
- PostgreSQL (source of truth for drivers/rides)
- Redis (geo search, fast state, atomic accept handling)

## Features Implemented

- Geo-based nearest driver discovery with Redis `GEOSEARCH`
- Dynamic driver location updates (`POST /drivers`)
- Ride lifecycle states:
  - `REQUESTED`
  - `SEARCHING`
  - `ASSIGNED`
  - `TIMEOUT`
- Concurrency-safe acceptance using Redis Lua atomic script.
- Idempotent driver acceptance via per-driver-per-ride idempotency keys
- Timeout and retry with next candidate batch
- Concurrency simulation endpoint to trigger simultaneous accepts

## Architecture Overview

### Data Layers

- PostgreSQL
  - `drivers` table: profile + latest location + availability
  - `rides` table: ride state, assigned driver, round metadata
- Redis
  - `drivers:geo`: geo index for nearest driver lookup
  - `driver:{driverId}` hash: fast availability/location state
  - `ride:{rideId}:state` hash: fast mutable ride state
  - `ride:{rideId}:notified` set: currently notified drivers
  - `ride:{rideId}:attempted` set: all tried drivers across rounds
  - `ride:{rideId}:accept:{driverId}` string: idempotency result cache

### Allocation Flow

1. Rider creates ride (`REQUESTED`)
2. System queries nearest drivers from Redis GEO index
3. It picks a batch (`BATCH_SIZE=3`), marks ride as `SEARCHING`, and starts response timer
4. Drivers call accept endpoint concurrently
5. Lua script atomically validates and assigns only one winner
6. If nobody accepts in response window, retry with next unattempted batch
7. If no candidates remain, ride transitions to `TIMEOUT`

## Concurrency Handling (Critical Part)

Driver acceptance runs through a single Redis Lua script, so all checks and updates execute atomically:

- Verify ride is still `SEARCHING`
- Verify driver belongs to currently notified set
- Verify no assignee exists already
- If valid, set `assignedDriverId` and move ride to `ASSIGNED`
- Persist result in idempotency key with TTL

Because Redis runs Lua scripts atomically, two simultaneous driver accept calls cannot both pass assignment checks.

## Idempotency Strategy

Idempotency key:

- `ride:{rideId}:accept:{driverId}`

Behavior:

- First accept stores final outcome (`ACCEPTED` or rejection reason)
- Retries from same driver for same ride return the same stored outcome
- Prevents duplicate side effects and inconsistent assignment state

## API Endpoints

### Health

- `GET /`

### Drivers

- `POST /drivers`
  - Creates or updates driver details/location/availability
  - Request body:

```json
{
  "id": "optional-uuid",
  "name": "Driver A",
  "latitude": 12.9716,
  "longitude": 77.5946,
  "isAvailable": true
}
```

### Rides

- `POST /rides`
  - Creates a ride and starts allocation
  - Request body:

```json
{
  "riderId": "rider-101",
  "pickupLatitude": 12.9721,
  "pickupLongitude": 77.5933
}
```

- `GET /rides/:rideId`
  - Fetch current ride state

- `POST /rides/:rideId/accept`
  - Driver attempts acceptance
  - Request body:

```json
{
  "driverId": "driver-uuid"
}
```

- `POST /rides/:rideId/simulate-concurrent-accept`
  - Simulates multiple drivers accepting concurrently
  - Request body:

```json
{
  "driverIds": ["driver-uuid-1", "driver-uuid-2", "driver-uuid-3"],
  "delayMs": 100
}
```

## Setup Instructions

## 1) Install dependencies

```bash
npm install
```

## 2) Configure environment

Copy `.env.example` to `.env` and update values.

```bash
cp .env.example .env
```

## 3) Start PostgreSQL and Redis

Default expected ports:

- PostgreSQL: `5432`
- Redis: `6379`

## 4) Run the app

```bash
npm run start:dev
```

Server starts on `http://localhost:3000`.

## Assumptions and Trade-offs

- Uses `synchronize=true` by default for assignment/demo speed (not for production).
- Retry scheduling uses in-process `setTimeout`; production systems should move this to durable job queues (BullMQ/SQS/Kafka).
- Redis is mandatory and treated as hot path for allocation + concurrency control.
- PostgreSQL remains source of truth and is updated after successful Redis atomic assignment.
- Acceptance idempotency is scoped by `rideId + driverId`.

## Suggested Demo Scenario

1. Create 5 nearby available drivers with `POST /drivers`.
2. Create a ride with `POST /rides`.
3. Hit `POST /rides/:rideId/simulate-concurrent-accept` with 3 driver IDs.
4. Observe:
   - Exactly one `ACCEPTED`
   - Others `REJECTED_ALREADY_ASSIGNED` (or equivalent)
5. Query `GET /rides/:rideId` to verify final assignee and `ASSIGNED` state.
