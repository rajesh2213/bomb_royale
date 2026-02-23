export type PlayerInput = {
  up?: boolean;
  down?: boolean;
  left?: boolean;
  right?: boolean;
};

export type PlayerState = {
  id: string;
  x: number;
  y: number;
  invulnerableUntil?: number;
  alive: boolean;

  maxBombs: number;
  activeBombs: number;
  bombRange: number;
};

export interface Bomb {
  id: string;
  ownerId: string;
  tileX: number;
  tileY: number;
  placedAt: number;
  explodeAt: number;
  range: number;
  exploded: boolean;
};

export type PowerupType = "RANGE" | "BOMB";

export interface Powerup {
  id: string;
  tileX: number;
  tileY: number;
  type: PowerupType;
}