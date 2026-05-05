import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { RideStatus } from './ride-status.enum';

@Entity('rides')
export class RideEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 120 })
  riderId!: string;

  @Column({ type: 'double precision' })
  pickupLatitude!: number;

  @Column({ type: 'double precision' })
  pickupLongitude!: number;

  @Column({
    type: 'enum',
    enum: RideStatus,
    default: RideStatus.REQUESTED,
  })
  status!: RideStatus;

  @Column({ type: 'uuid', nullable: true })
  assignedDriverId!: string | null;

  @Column({ type: 'int', default: 0 })
  notifiedRound!: number;

  @Column({ type: 'timestamp', nullable: true })
  assignedAt!: Date | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
