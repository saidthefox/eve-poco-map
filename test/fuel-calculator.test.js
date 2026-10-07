const test = require('node:test');
const assert = require('node:assert/strict');

const { calculateStructureFuel } = require('../server/fuel-calculator');

const online = name => ({ name, state: 'online' });

test('counts all three Athanor reaction modules at the 20% refinery discount', () => {
  const fuel = calculateStructureFuel(35835, [
    online('Composite Reactions'),
    online('Biochemical Reactions'),
    online('Hybrid Reactions'),
  ]);

  assert.equal(fuel.fuel_per_hour, 36);
  assert.equal(fuel.fuel_per_day, 864);
  assert.equal(fuel.service_breakdown.length, 3);
  assert.deepEqual(fuel.service_breakdown.map(svc => svc.actual_fuel_per_hour), [12, 12, 12]);
});

test('counts three Tatara reactors independently from reprocessing', () => {
  const fuel = calculateStructureFuel(35836, [
    online('Composite Reactions'),
    online('Biochemical Reactions'),
    online('Hybrid Reactions'),
    online('Reprocessing'),
  ]);

  assert.equal(fuel.fuel_per_hour, 41.25);
  assert.equal(fuel.fuel_per_day, 990);
});

test('counts capital manufacturing as a separate engineering service', () => {
  const fuel = calculateStructureFuel(35826, [
    online('Manufacturing (Standard)'),
    online('Manufacturing (Capitals)'),
  ]);

  assert.equal(fuel.fuel_per_hour, 27);
  assert.equal(fuel.fuel_per_day, 648);
});

test('counts the Metenox automatic moon drill fuel-block burn', () => {
  const fuel = calculateStructureFuel(81826, [online('Automatic Moon Drilling')]);

  assert.equal(fuel.fuel_per_hour, 5);
  assert.equal(fuel.fuel_per_day, 120);
});

test('deduplicates the three ESI activities supplied by one research lab', () => {
  const fuel = calculateStructureFuel(35825, [
    online('Material Efficiency Research'),
    online('Time Efficiency Research'),
    online('Blueprint Copying'),
  ]);

  assert.equal(fuel.fuel_per_hour, 7.5);
  assert.equal(fuel.service_breakdown.length, 1);
});

test('reports an unmapped online service instead of silently losing it', () => {
  const fuel = calculateStructureFuel(35835, [online('Future Service')]);

  assert.equal(fuel.fuel_per_hour, 0);
  assert.deepEqual(fuel.unmapped_online_services, ['Future Service']);
});
