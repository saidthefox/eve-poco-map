// Fuel-block consumption for the service names returned by ESI's
// corporation-structures endpoint. Rates are fuel blocks per hour.
const SERVICE_FUEL_RATES = Object.freeze({
  'Clone Bay':                     10,
  'Reprocessing':                  10,
  'Manufacturing (Standard)':      12,
  'Manufacturing (Capitals)':      24,
  'Material Efficiency Research':  10,
  'Time Efficiency Research':      10,
  'Blueprint Copying':             10,
  'Invention':                     12,
  'Moon Drilling':                  5,
  'Automatic Moon Drilling':        5,
  'Market':                        40,
  'Reaction':                      15,
  'Composite Reactions':           15,
  'Biochemical Reactions':         15,
  'Hybrid Reactions':              15,
});

const ENGINEERING_SERVICES = new Set([
  'Manufacturing (Standard)', 'Manufacturing (Capitals)',
  'Material Efficiency Research', 'Time Efficiency Research',
  'Blueprint Copying', 'Invention',
]);

const REFINERY_SERVICES = new Set([
  'Reprocessing', 'Reaction', 'Composite Reactions',
  'Biochemical Reactions', 'Hybrid Reactions',
]);

const CITADEL_SERVICES = new Set(['Clone Bay', 'Market']);

// Structure role bonuses expressed as consumption multipliers.
const STRUCTURE_FUEL_BONUS = {
  35825: { category: ENGINEERING_SERVICES, bonus: 0.75 }, // Raitaru
  35826: { category: ENGINEERING_SERVICES, bonus: 0.75 }, // Azbel
  35827: { category: ENGINEERING_SERVICES, bonus: 0.75 }, // Sotiyo
  35835: { category: REFINERY_SERVICES,    bonus: 0.80 }, // Athanor
  35836: { category: REFINERY_SERVICES,    bonus: 0.75 }, // Tatara
  35832: { category: CITADEL_SERVICES,     bonus: 0.75 }, // Astrahus
  35833: { category: CITADEL_SERVICES,     bonus: 0.75 }, // Fortizar
  35834: { category: CITADEL_SERVICES,     bonus: 0.75 }, // Keepstar
};

const FUEL_BLOCK_PRICE = 18000;

// ESI exposes these three activities separately even though one physical
// research-lab module provides all of them.
const RESEARCH_LAB_SERVICES = new Set([
  'Material Efficiency Research', 'Time Efficiency Research', 'Blueprint Copying',
]);

function calculateStructureFuel(typeId, services) {
  const bonusInfo = STRUCTURE_FUEL_BONUS[typeId];
  let totalFuelPerHour = 0;
  const serviceBreakdown = [];
  const unmappedOnlineServices = [];
  let researchLabCounted = false;

  for (const svc of services) {
    if (svc.state !== 'online') continue;

    if (RESEARCH_LAB_SERVICES.has(svc.name)) {
      if (researchLabCounted) continue;
      researchLabCounted = true;
    }

    const baseFuel = SERVICE_FUEL_RATES[svc.name];
    if (baseFuel == null) {
      unmappedOnlineServices.push(svc.name);
      continue;
    }

    let actualFuel = baseFuel;
    let bonused = false;
    if (bonusInfo && bonusInfo.category.has(svc.name)) {
      actualFuel = baseFuel * bonusInfo.bonus;
      bonused = true;
    }

    const displayName = RESEARCH_LAB_SERVICES.has(svc.name) ? 'Research Lab' : svc.name;
    totalFuelPerHour += actualFuel;
    serviceBreakdown.push({
      name: displayName,
      base_fuel_per_hour: baseFuel,
      actual_fuel_per_hour: actualFuel,
      bonused,
    });
  }

  const fuelPerDay = totalFuelPerHour * 24;
  const fuelPerMonth = fuelPerDay * 30;
  return {
    fuel_per_hour: totalFuelPerHour,
    fuel_per_day: fuelPerDay,
    fuel_per_month: fuelPerMonth,
    isk_per_day: fuelPerDay * FUEL_BLOCK_PRICE,
    isk_per_month: fuelPerMonth * FUEL_BLOCK_PRICE,
    service_breakdown: serviceBreakdown,
    unmapped_online_services: unmappedOnlineServices,
  };
}

module.exports = {
  FUEL_BLOCK_PRICE,
  SERVICE_FUEL_RATES,
  calculateStructureFuel,
};
