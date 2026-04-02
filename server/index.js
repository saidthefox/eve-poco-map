const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const axios = require('axios');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Data directory for cached universe data
const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// ESI base URL
const ESI_BASE = 'https://esi.evetech.net/latest';

// Empire regions (regions with high-sec space)
const EMPIRE_REGION_IDS = [
  // Amarr Empire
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
];

// Helper to load cached data
function loadCachedData(filename) {
  const filepath = path.join(DATA_DIR, filename);
  if (fs.existsSync(filepath)) {
    return JSON.parse(fs.readFileSync(filepath, 'utf8'));
  }
  return null;
}

// Helper to save cached data
function saveCachedData(filename, data) {
  const filepath = path.join(DATA_DIR, filename);
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2));
}

// Fetch with retry
async function fetchWithRetry(url, retries = 3, delay = 1000) {
  for (let i = 0; i < retries; i++) {
    try {
      const response = await axios.get(url);
      return response.data;
    } catch (error) {
      if (i === retries - 1) throw error;
      await new Promise(resolve => setTimeout(resolve, delay * (i + 1)));
    }
  }
}

// Get all regions
app.get('/api/regions', async (req, res) => {
  try {
    let regions = loadCachedData('regions.json');
    
    if (!regions) {
      console.log('Fetching regions from ESI...');
      const regionIds = await fetchWithRetry(`${ESI_BASE}/universe/regions/`);
      
      regions = [];
      for (const regionId of regionIds) {
        try {
          const regionData = await fetchWithRetry(`${ESI_BASE}/universe/regions/${regionId}/`);
          regions.push(regionData);
          console.log(`Fetched region: ${regionData.name}`);
        } catch (err) {
          console.error(`Failed to fetch region ${regionId}:`, err.message);
        }
      }
      
      saveCachedData('regions.json', regions);
    }
    
    // Filter to empire regions if requested
    const empireOnly = req.query.empire === 'true';
    if (empireOnly) {
      regions = regions.filter(r => EMPIRE_REGION_IDS.includes(r.region_id));
    }
    
    res.json(regions);
  } catch (error) {
    console.error('Error fetching regions:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get constellation details
app.get('/api/constellations/:id', async (req, res) => {
  try {
    const data = await fetchWithRetry(`${ESI_BASE}/universe/constellations/${req.params.id}/`);
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get system details
app.get('/api/systems/:id', async (req, res) => {
  try {
    const data = await fetchWithRetry(`${ESI_BASE}/universe/systems/${req.params.id}/`);
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get stargate details (for connections)
app.get('/api/stargates/:id', async (req, res) => {
  try {
    const data = await fetchWithRetry(`${ESI_BASE}/universe/stargates/${req.params.id}/`);
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get full universe data (systems, connections) for empire space
app.get('/api/universe/empire', async (req, res) => {
  try {
    let universeData = loadCachedData('empire_universe.json');
    
    if (universeData) {
      console.log('Returning cached empire universe data');
      return res.json(universeData);
    }
    
    console.log('Building empire universe data... This may take a few minutes.');
    
    // Get all regions
    let regions = loadCachedData('regions.json');
    if (!regions) {
      console.log('Fetching all regions...');
      const regionIds = await fetchWithRetry(`${ESI_BASE}/universe/regions/`);
      regions = [];
      for (const regionId of regionIds) {
        try {
          const regionData = await fetchWithRetry(`${ESI_BASE}/universe/regions/${regionId}/`);
          regions.push(regionData);
        } catch (err) {
          console.error(`Failed to fetch region ${regionId}`);
        }
        // Small delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      saveCachedData('regions.json', regions);
    }
    
    // Filter to empire regions
    const empireRegions = regions.filter(r => EMPIRE_REGION_IDS.includes(r.region_id));
    
    console.log(`Processing ${empireRegions.length} empire regions...`);
    
    const systems = {};
    const connections = new Set();
    
    for (const region of empireRegions) {
      console.log(`Processing region: ${region.name}`);
      
      for (const constellationId of region.constellations || []) {
        try {
          const constellation = await fetchWithRetry(`${ESI_BASE}/universe/constellations/${constellationId}/`);
          
          for (const systemId of constellation.systems || []) {
            try {
              const system = await fetchWithRetry(`${ESI_BASE}/universe/systems/${systemId}/`);
              
              systems[systemId] = {
                id: systemId,
                name: system.name,
                region_id: region.region_id,
                region_name: region.name,
                constellation_id: constellationId,
                constellation_name: constellation.name,
                security_status: system.security_status,
                position: system.position,
                stargates: system.stargates || [],
                planets: system.planets ? system.planets.length : 0
              };
              
              // Get stargate connections
              for (const stargateId of system.stargates || []) {
                try {
                  const stargate = await fetchWithRetry(`${ESI_BASE}/universe/stargates/${stargateId}/`);
                  const destSystemId = stargate.destination.system_id;
                  
                  // Create sorted connection key to avoid duplicates
                  const connKey = [systemId, destSystemId].sort().join('-');
                  connections.add(connKey);
                } catch (err) {
                  // Ignore stargate errors
                }
              }
            } catch (err) {
              console.error(`Failed to fetch system ${systemId}`);
            }
            
            // Small delay
            await new Promise(resolve => setTimeout(resolve, 30));
          }
        } catch (err) {
          console.error(`Failed to fetch constellation ${constellationId}`);
        }
      }
    }
    
    universeData = {
      regions: empireRegions.map(r => ({
        id: r.region_id,
        name: r.name,
        constellations: r.constellations
      })),
      systems: systems,
      connections: Array.from(connections).map(c => {
        const [from, to] = c.split('-').map(Number);
        return { from, to };
      }),
      fetchedAt: new Date().toISOString()
    };
    
    saveCachedData('empire_universe.json', universeData);
    console.log('Empire universe data cached successfully!');
    
    res.json(universeData);
  } catch (error) {
    console.error('Error building universe data:', error);
    res.status(500).json({ error: error.message });
  }
});

// POCO data endpoint - save uploaded POCO data
app.post('/api/poco', (req, res) => {
  try {
    const pocoData = req.body;
    saveCachedData('poco_data.json', pocoData);
    res.json({ success: true, count: Object.keys(pocoData).length });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get POCO data
app.get('/api/poco', (req, res) => {
  try {
    const rawPocoData = loadCachedData('poco_data.json') || {};
    
    // Check if data needs transformation
    if (rawPocoData.customs_offices && Array.isArray(rawPocoData.customs_offices)) {
      // Transform from customs_offices array to system_id keyed object
      const universeData = loadCachedData('empire_universe.json');
      
      if (!universeData || !universeData.systems) {
        console.log('Warning: Universe data not loaded, cannot transform POCO data');
        return res.json({});
      }
      
      // Create system name to ID lookup
      const systemNameToId = {};
      Object.entries(universeData.systems).forEach(([id, system]) => {
        systemNameToId[system.name] = id;
      });
      
      // Transform the data
      const transformedData = {};
      rawPocoData.customs_offices.forEach(poco => {
        const systemId = systemNameToId[poco.system];
        if (systemId) {
          if (!transformedData[systemId]) {
            transformedData[systemId] = [];
          }
          transformedData[systemId].push({
            planet_name: poco.location,
            owner: poco.corp,
            planet: poco.planet,
            first_seen: poco.first_seen,
            last_seen: poco.last_seen
          });
        }
      });
      
      return res.json(transformedData);
    }
    
    // Data is already in correct format
    res.json(rawPocoData);
  } catch (error) {
    console.error('Error loading POCO data:', error);
    res.status(500).json({ error: error.message });
  }
});

// Serve static files in production
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, '../client/build')));
  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '../client/build/index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`EVE POCO Map server running on port ${PORT}`);
  console.log(`API available at http://localhost:${PORT}/api`);
});
