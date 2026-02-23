export const TileType = {
  Floor: 0,
  Permanent: 1,
  Destructible: 2,
} as const;

export type Module = {
  grid: TileType[][];
};

export type TileType = (typeof TileType)[keyof typeof TileType];