// power kW, top m/s, mass kg (with rider), grip multipliers, travel m
export const BIKES = [
  { name: 'Kestrel 600R', type: 'Sport', power: 82, top: 72, mass: 265, grip: 1.14, offroad: 0.52, brake: 1.12, turn: 1.0, maxLean: 0.95, stiff: 1.35, travel: 0.12, wheel: 0.31, base: 1.38, perk: 'Slipstream: less drag at speed', drag: 0.26, fuel: 16, unlock: 0 },
  { name: 'Marten 790', type: 'Naked', power: 70, top: 62, mass: 272, grip: 1.07, offroad: 0.62, brake: 1.05, turn: 1.14, maxLean: 0.9, stiff: 1.15, travel: 0.13, wheel: 0.31, base: 1.4, perk: 'Flickable: quickest direction changes', drag: 0.38, fuel: 15, unlock: 0 },
  { name: 'Ibex 900', type: 'Adventure', power: 66, top: 57, mass: 312, grip: 1.02, offroad: 0.9, brake: 1.0, turn: 0.95, maxLean: 0.82, stiff: 0.85, travel: 0.22, wheel: 0.34, base: 1.55, perk: 'All-terrain: keeps grip on dirt, gravel and snow', drag: 0.42, fuel: 23, unlock: 0 },
  { name: 'Hare 250', type: 'Dirt', power: 31, top: 38, mass: 192, grip: 0.95, offroad: 0.98, brake: 0.98, turn: 1.28, maxLean: 0.8, stiff: 0.75, travel: 0.28, wheel: 0.34, base: 1.44, perk: 'Featherweight: agile on trails, soft landings', drag: 0.45, fuel: 8, unlock: 2 },
  { name: 'Albatross 1300', type: 'Touring', power: 88, top: 60, mass: 402, grip: 1.04, offroad: 0.55, brake: 0.95, turn: 0.78, maxLean: 0.74, stiff: 0.95, travel: 0.16, wheel: 0.31, base: 1.66, perk: 'Planted: crosswinds barely move it, sips fuel', drag: 0.3, fuel: 28, unlock: 4 },
  { name: 'Old Bison 1100', type: 'Cruiser', power: 58, top: 50, mass: 356, grip: 0.98, offroad: 0.56, brake: 0.86, turn: 0.82, maxLean: 0.62, stiff: 0.9, travel: 0.11, wheel: 0.32, base: 1.68, perk: 'Torque: strongest pull from a standstill', drag: 0.48, fuel: 19, torque: 1.3, unlock: 6 },
];
