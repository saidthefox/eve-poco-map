/**
 * EVE Universe Data Fetcher
 * 
 * This script fetches and caches all empire space universe data from ESI.
 * Run this once before starting the app to pre-populate the cache.
 * 
 * Usage: node server/fetchUniverseData.js
 */

const axios = require('axios');
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const ESI_BASE = 'https://esi.evetech.net/latest';

// Regions on the map: every region with high-sec systems, plus Curse (NPC null), where QUARTER
// MACHINES has held offices since November 2026.
const EMPIRE_REGION_IDS = [
  10000001, // Derelik
  10000002, // The Forge
  10000016, // Lonetrek
  10000020, // Tash-Murkon
  10000028, // Molden Heath
  10000030, // Heimatar
  10000032, // Sinq Laison
  10000033, // The Citadel
  10000036, // Devoid
  10000037, // Everyshore
  10000038, // The Bleak Lands
  10000042, // Metropolis
  10000043, // Domain
  10000044, // Solitude
  10000048, // Placid
  10000049, // Khanid
  10000052, // Kador
  10000054, // Aridia
  10000064, // Essence
  10000065, // Kor-Azor
  10000067, // Genesis
  10000068, // Verge Vendor
  10000069, // Black Rise
  10000012, // Curse (NPC null)
];

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

async function fetchWithRetry(url, retries = 3, delay = 1000) {
  for (let i = 0; i < retries; i++) {
    try {
      const response = await axios.get(url);
      return response.data;
    } catch (error) {
      if (i === retries - 1) throw error;
      console.log(`  Retry ${i + 1}/${retries} for ${url}`);
      await new Promise(resolve => setTimeout(resolve, delay * (i + 1)));
    }
  }
}

async function fetchUniverseData() {
  console.log('╔══════════════════════════════════════════════════════════╗');
  console.log('║     EVE Online Universe Data Fetcher for Empire Space    ║');
  console.log('╚══════════════════════════════════════════════════════════╝\n');
  
  // Step 1: Fetch all regions
  console.log('Step 1: Fetching all region data...');
  const regionIds = await fetchWithRetry(`${ESI_BASE}/universe/regions/`);
  console.log(`  Found ${regionIds.length} total regions`);
  
  const regions = [];
  for (let i = 0; i < regionIds.length; i++) {
    const regionId = regionIds[i];
    try {
      const regionData = await fetchWithRetry(`${ESI_BASE}/universe/regions/${regionId}/`);
      regions.push(regionData);
      process.stdout.write(`\r  Fetched ${i + 1}/${regionIds.length} regions: ${regionData.name.padEnd(30)}`);
    } catch (err) {
      console.error(`\n  Failed to fetch region ${regionId}: ${err.message}`);
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  console.log('\n  ✓ All regions fetched');
  fs.writeFileSync(path.join(DATA_DIR, 'regions.json'), JSON.stringify(regions, null, 2));
  
  // Step 2: Filter to empire regions
  const empireRegions = regions.filter(r => EMPIRE_REGION_IDS.includes(r.region_id));
  console.log(`\nStep 2: Processing ${empireRegions.length} empire regions...`);
  
  const systems = {};
  const connections = new Set();
  let totalSystems = 0;
  let processedSystems = 0;
  
  // Count total systems first
  for (const region of empireRegions) {
    for (const constId of region.constellations || []) {
      try {
        const constellation = await fetchWithRetry(`${ESI_BASE}/universe/constellations/${constId}/`);
        totalSystems += constellation.systems?.length || 0;
      } catch (e) {}
    }
  }
  console.log(`  Total systems to fetch: ${totalSystems}`);
  
  // Step 3: Fetch all systems and connections
  console.log('\nStep 3: Fetching systems and stargate connections...');
  
  for (const region of empireRegions) {
    console.log(`\n  Region: ${region.name}`);
    
    for (const constellationId of region.constellations || []) {
      let constellation;
      try {
        constellation = await fetchWithRetry(`${ESI_BASE}/universe/constellations/${constellationId}/`);
      } catch (err) {
        console.error(`    Failed to fetch constellation ${constellationId}`);
        continue;
      }
      
      for (const systemId of constellation.systems || []) {
        try {
          const system = await fetchWithRetry(`${ESI_BASE}/universe/systems/${systemId}/`);
          processedSystems++;
          
          const secStatus = system.security_status;
          // EVE treats 0.45-0.5 as high sec (it displays as 0.5).
          const secClass = secStatus >= 0.45 ? 'high' : secStatus > 0 ? 'low' : 'null';
          
          systems[systemId] = {
            id: systemId,
            name: system.name,
            region_id: region.region_id,
            region_name: region.name,
            constellation_id: constellationId,
            constellation_name: constellation.name,
            security_status: secStatus,
            security_class: secClass,
            position: system.position,
            stargates: system.stargates || [],
            planets: system.planets ? system.planets.length : 0
          };
          
          process.stdout.write(`\r    Progress: ${processedSystems}/${totalSystems} - ${system.name.padEnd(25)} [${secClass.toUpperCase()}]`);
          
          // Fetch stargate destinations
          for (const stargateId of system.stargates || []) {
            try {
              const stargate = await fetchWithRetry(`${ESI_BASE}/universe/stargates/${stargateId}/`);
              const destSystemId = stargate.destination.system_id;
              const connKey = [systemId, destSystemId].sort().join('-');
              connections.add(connKey);
            } catch (err) {
              // Skip failed stargates
            }
          }
          
        } catch (err) {
          console.error(`\n    Failed to fetch system ${systemId}: ${err.message}`);
        }
        
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    }
  }
  
  console.log('\n\nStep 4: Building final dataset...');
  
  // Process connections to identify regional/constellation jumps
  const connectionList = Array.from(connections).map(c => {
    const [from, to] = c.split('-').map(Number);
    const fromSystem = systems[from];
    const toSystem = systems[to];
    
    let type = 'internal';
    if (fromSystem && toSystem) {
      if (fromSystem.region_id !== toSystem.region_id) {
        type = 'regional';
      } else if (fromSystem.constellation_id !== toSystem.constellation_id) {
        type = 'constellation';
      }
    }
    
    return { from, to, type };
  });
  
  const universeData = {
    regions: empireRegions.map(r => ({
      id: r.region_id,
      name: r.name,
      constellations: r.constellations
    })),
    systems: systems,
    connections: connectionList,
    stats: {
      regionCount: empireRegions.length,
      systemCount: Object.keys(systems).length,
      connectionCount: connectionList.length,
      highSecCount: Object.values(systems).filter(s => s.security_class === 'high').length,
      lowSecCount: Object.values(systems).filter(s => s.security_class === 'low').length,
      nullSecCount: Object.values(systems).filter(s => s.security_class === 'null').length
    },
    fetchedAt: new Date().toISOString()
  };
  
  const outPath = path.join(DATA_DIR, 'empire_universe.json');
  fs.writeFileSync(outPath, JSON.stringify(universeData, null, 2));
  
  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log('║                    Fetch Complete!                       ║');
  console.log('╠══════════════════════════════════════════════════════════╣');
  console.log(`║  Regions:     ${String(universeData.stats.regionCount).padStart(5)}                                   ║`);
  console.log(`║  Systems:     ${String(universeData.stats.systemCount).padStart(5)}                                   ║`);
  console.log(`║  Connections: ${String(universeData.stats.connectionCount).padStart(5)}                                   ║`);
  console.log(`║  High-sec:    ${String(universeData.stats.highSecCount).padStart(5)}                                   ║`);
  console.log(`║  Low-sec:     ${String(universeData.stats.lowSecCount).padStart(5)}                                   ║`);
  console.log(`║  Null-sec:    ${String(universeData.stats.nullSecCount).padStart(5)}                                   ║`);
  console.log('╠══════════════════════════════════════════════════════════╣');
  console.log(`║  Data saved to: ${outPath.substring(0, 40).padEnd(40)} ║`);
  console.log('╚══════════════════════════════════════════════════════════╝');
}

fetchUniverseData().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
