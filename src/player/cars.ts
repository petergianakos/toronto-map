// The garage: every car you can drive. Each has its own look (see car-model.ts), handling and engine sound.
// All names and designs are made up for this game, inspired by kinds of cars, not copies of real ones.

export interface CarSpec {
  id: string;
  name: string;
  kind: string; // one-line description for the garage
  color: number;
  engine: string; // engine sound preset (audio/engine-worklet.ts)
  // handling
  maxSpeed: number; // m/s
  boostSpeed: number; // m/s
  accel: number; // m/s² off the line
  torque: number; // how long the pull lasts towards top speed (higher = stronger near the top; electric cars stay strong)
  brake: number;
  grip: number; // sideways grip (lower = slides more)
  steer: number; // steering lock at low speed (radians)
  steerFast: number; // steering lock at top speed
  mass: number; // 1 = normal: heavier cars shove traffic further and get pushed around less
  // size, for bumping into things
  length: number;
  width: number;
  eye: [number, number]; // hood camera height and forward offset
}

export const CARS: CarSpec[] = [
  {
    id: 'vespera', name: 'Vespera V12', kind: 'Italian-style supercar: fastest, sharpest, loudest', color: 0xb3000f, engine: 'v12',
    maxSpeed: 64, boostSpeed: 80, accel: 19, torque: 1.6, brake: 44, grip: 10.5, steer: 0.62, steerFast: 0.12, mass: 0.9,
    length: 4.6, width: 2.0, eye: [1.02, -0.2],
  },
  {
    id: 'ironclad', name: 'Ironclad Hellion', kind: 'Muscle car: huge V8 shove, loves to slide', color: 0xd9581c, engine: 'v8',
    maxSpeed: 55, boostSpeed: 72, accel: 17.5, torque: 1.4, brake: 32, grip: 7, steer: 0.6, steerFast: 0.105, mass: 1.3,
    length: 5.0, width: 1.98, eye: [1.25, -0.5],
  },
  {
    id: 'grizzly', name: 'Grizzly 1500', kind: 'Full-size pickup: slow but nothing gets in its way', color: 0x1f3352, engine: 'truck',
    maxSpeed: 46, boostSpeed: 58, accel: 12.5, torque: 1.3, brake: 30, grip: 7.6, steer: 0.58, steerFast: 0.1, mass: 1.8,
    length: 5.7, width: 2.05, eye: [1.78, -0.55],
  },
  {
    id: 'volta', name: 'Volta S', kind: 'Electric saloon: silent and brutally quick off the line', color: 0xe9eaec, engine: 'ev',
    maxSpeed: 50, boostSpeed: 64, accel: 23, torque: 2.2, brake: 38, grip: 9.2, steer: 0.62, steerFast: 0.11, mass: 1.35,
    length: 4.75, width: 1.95, eye: [1.22, -0.45],
  },
  {
    id: 'kessler', name: 'Kessler K6', kind: 'German sports coupe: the best balance and grip', color: 0x1d4fa3, engine: 'i6',
    maxSpeed: 56, boostSpeed: 71, accel: 16.5, torque: 1.6, brake: 42, grip: 11.5, steer: 0.66, steerFast: 0.125, mass: 1.0,
    length: 4.7, width: 1.9, eye: [1.2, -0.45],
  },
];

export const carById = (id: string | null) => CARS.find((c) => c.id === id) ?? CARS[4];
