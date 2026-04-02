/**
 * ESI POCO Data Fetcher
 * 
 * This script helps you fetch POCO data from ESI for your corporation.
 * 
 * SETUP:
 * 1. Create an ESI application at https://developers.eveonline.com/
 * 2. Add the scope: esi-planets.read_customs_offices.v1
 * 3. Set callback URL to: http://localhost:3001/esi-callback
 * 4. Create a .env file with your credentials (see below)
 * 5. Run this script: node server/fetchPocoData.js
 * 
 * .env file format:
 * ESI_CLIENT_ID=your_client_id
 * ESI_SECRET_KEY=your_secret_key
 * ESI_CALLBACK_URL=http://localhost:3001/esi-callback
 */

const express = require('express');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

// Load environment variables from .env file if it exists
const envPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent.split('\n').forEach(line => {
    const [key, value] = line.split('=');
    if (key && value) {
      process.env[key.trim()] = value.trim();
    }
  });
}

const CLIENT_ID = process.env.ESI_CLIENT_ID;
const SECRET_KEY = process.env.ESI_SECRET_KEY;
const CALLBACK_URL = process.env.ESI_CALLBACK_URL || 'http://localhost:3001/esi-callback';
const ESI_BASE = 'https://esi.evetech.net/latest';
const LOGIN_BASE = 'https://login.eveonline.com/v2/oauth';

if (!CLIENT_ID || !SECRET_KEY) {
  console.log(`
╔══════════════════════════════════════════════════════════════════╗
║                    ESI POCO Data Fetcher                         ║
╠══════════════════════════════════════════════════════════════════╣
║                                                                  ║
║  ERROR: Missing ESI credentials!                                 ║
║                                                                  ║
║  Please create a .env file in the project root with:             ║
║                                                                  ║
║    ESI_CLIENT_ID=your_client_id_here                            ║
║    ESI_SECRET_KEY=your_secret_key_here                          ║
║    ESI_CALLBACK_URL=http://localhost:3001/esi-callback          ║
║                                                                  ║
║  Get your credentials from:                                      ║
║  https://developers.eveonline.com/                               ║
║                                                                  ║
║  Required scope: esi-planets.read_customs_offices.v1             ║
║                                                                  ║
╚══════════════════════════════════════════════════════════════════╝
`);
  process.exit(1);
}

const app = express();
const PORT = 3001;

// Store for OAuth state
let authState = null;
let accessToken = null;
let characterId = null;
let corporationId = null;

// Generate authorization URL
function getAuthUrl() {
  const state = Math.random().toString(36).substring(7);
  authState = state;
  
  const scopes = 'esi-planets.read_customs_offices.v1 esi-characters.read_corporation_roles.v1';
  
  return `${LOGIN_BASE}/authorize?` +
    `response_type=code&` +
    `redirect_uri=${encodeURIComponent(CALLBACK_URL)}&` +
    `client_id=${CLIENT_ID}&` +
    `scope=${encodeURIComponent(scopes)}&` +
    `state=${state}`;
}

// Exchange code for token
async function getToken(code) {
  const auth = Buffer.from(`${CLIENT_ID}:${SECRET_KEY}`).toString('base64');
  
  const response = await axios.post(`${LOGIN_BASE}/token`, 
    `grant_type=authorization_code&code=${code}`,
    {
      headers: {
        'Authorization': `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    }
  );
  
  return response.data;
}

// Verify token and get character info
async function verifyToken(token) {
  const response = await axios.get(`${LOGIN_BASE}/verify`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  return response.data;
}

// Get character's corporation
async function getCorporation(charId, token) {
  const response = await axios.get(
    `${ESI_BASE}/characters/${charId}/?datasource=tranquility`,
    { headers: { 'Authorization': `Bearer ${token}` } }
  );
  return response.data.corporation_id;
}

// Fetch POCO data
async function fetchPocoData(corpId, token) {
  console.log(`\nFetching POCOs for corporation ${corpId}...`);
  
  try {
    const response = await axios.get(
      `${ESI_BASE}/corporations/${corpId}/customs_offices/?datasource=tranquility`,
      { headers: { 'Authorization': `Bearer ${token}` } }
    );
    
    const pocos = response.data;
    console.log(`Found ${pocos.length} POCOs`);
    
    // Group by system and enrich with system names
    const pocosBySystem = {};
    
    for (const poco of pocos) {
      const systemId = poco.system_id;
      
      if (!pocosBySystem[systemId]) {
        // Get system info
        const systemResponse = await axios.get(
          `${ESI_BASE}/universe/systems/${systemId}/?datasource=tranquility`
        );
        pocosBySystem[systemId] = {
          system_name: systemResponse.data.name,
          pocos: []
        };
      }
      
      // Get planet info
      let planetName = `Planet ${poco.planet_id}`;
      try {
        const planetResponse = await axios.get(
          `${ESI_BASE}/universe/planets/${poco.office_id}/?datasource=tranquility`
        );
        planetName = planetResponse.data.name;
      } catch (e) {
        // Planet lookup failed, use ID
      }
      
      pocosBySystem[systemId].pocos.push({
        planet_id: poco.planet_id,
        planet_name: planetName,
        office_id: poco.office_id,
        reinforce_exit_start: poco.reinforce_exit_start,
        reinforce_exit_end: poco.reinforce_exit_end,
        alliance_tax_rate: poco.alliance_tax_rate,
        corporation_tax_rate: poco.corporation_tax_rate,
        standing_level: poco.standing_level,
        terrible_standing_tax_rate: poco.terrible_standing_tax_rate,
        bad_standing_tax_rate: poco.bad_standing_tax_rate,
        neutral_standing_tax_rate: poco.neutral_standing_tax_rate,
        good_standing_tax_rate: poco.good_standing_tax_rate,
        excellent_standing_tax_rate: poco.excellent_standing_tax_rate
      });
      
      process.stdout.write('.');
    }
    
    console.log('\n');
    return pocosBySystem;
    
  } catch (error) {
    if (error.response?.status === 403) {
      console.error('Access denied. Make sure your character has Director role in the corporation.');
    } else {
      console.error('Error fetching POCOs:', error.message);
    }
    return null;
  }
}

// Routes
app.get('/', (req, res) => {
  res.send(`
    <html>
      <head>
        <title>ESI POCO Fetcher</title>
        <style>
          body { 
            font-family: 'Segoe UI', sans-serif; 
            background: #0a0e17; 
            color: #e2e8f0;
            display: flex;
            justify-content: center;
            align-items: center;
            min-height: 100vh;
            margin: 0;
          }
          .container {
            text-align: center;
            padding: 2rem;
            background: #111827;
            border-radius: 8px;
            border: 1px solid #2d3748;
            max-width: 500px;
          }
          h1 { color: #06b6d4; margin-bottom: 1rem; }
          p { color: #94a3b8; margin-bottom: 2rem; }
          a {
            display: inline-block;
            padding: 1rem 2rem;
            background: #06b6d4;
            color: #0a0e17;
            text-decoration: none;
            border-radius: 4px;
            font-weight: 600;
            transition: all 0.2s;
          }
          a:hover {
            background: #22d3ee;
            transform: translateY(-2px);
          }
        </style>
      </head>
      <body>
        <div class="container">
          <h1>ESI POCO Fetcher</h1>
          <p>Log in with your EVE character to fetch your corporation's POCO data.<br>
          Your character must have Director role to access POCO info.</p>
          <a href="${getAuthUrl()}">Login with EVE Online</a>
        </div>
      </body>
    </html>
  `);
});

app.get('/esi-callback', async (req, res) => {
  const { code, state } = req.query;
  
  if (state !== authState) {
    return res.status(400).send('Invalid state parameter');
  }
  
  try {
    // Get tokens
    const tokenData = await getToken(code);
    accessToken = tokenData.access_token;
    
    // Get character info
    const charInfo = await verifyToken(accessToken);
    characterId = charInfo.CharacterID;
    console.log(`\nLogged in as: ${charInfo.CharacterName}`);
    
    // Get corporation
    corporationId = await getCorporation(characterId, accessToken);
    console.log(`Corporation ID: ${corporationId}`);
    
    // Fetch POCO data
    const pocoData = await fetchPocoData(corporationId, accessToken);
    
    if (pocoData) {
      // Save to file
      const outPath = path.join(__dirname, 'data', 'corp_poco_data.json');
      fs.writeFileSync(outPath, JSON.stringify(pocoData, null, 2));
      
      // Also save in the format the app expects
      const appFormat = {};
      for (const [systemId, data] of Object.entries(pocoData)) {
        appFormat[systemId] = data.pocos.map(p => ({
          planet_name: p.planet_name,
          owner: charInfo.CharacterName + "'s Corp",
          tax_rate: p.neutral_standing_tax_rate,
          alliance_tax: p.alliance_tax_rate,
          corp_tax: p.corporation_tax_rate
        }));
      }
      
      const appOutPath = path.join(__dirname, 'data', 'poco_data.json');
      fs.writeFileSync(appOutPath, JSON.stringify(appFormat, null, 2));
      
      res.send(`
        <html>
          <head>
            <title>POCO Data Fetched!</title>
            <style>
              body { 
                font-family: 'Segoe UI', sans-serif; 
                background: #0a0e17; 
                color: #e2e8f0;
                display: flex;
                justify-content: center;
                align-items: center;
                min-height: 100vh;
                margin: 0;
              }
              .container {
                text-align: center;
                padding: 2rem;
                background: #111827;
                border-radius: 8px;
                border: 1px solid #10b981;
                max-width: 500px;
              }
              h1 { color: #10b981; margin-bottom: 1rem; }
              p { color: #94a3b8; }
              .count { font-size: 3rem; color: #10b981; }
            </style>
          </head>
          <body>
            <div class="container">
              <h1>✓ POCO Data Fetched!</h1>
              <p class="count">${Object.keys(pocoData).length} systems</p>
              <p>Data saved to:<br>
              <code>server/data/poco_data.json</code></p>
              <p>You can now close this window and start the main app.</p>
            </div>
          </body>
        </html>
      `);
      
      console.log(`\n✓ POCO data saved to: ${appOutPath}`);
      console.log('You can now close this window and run the main app.');
      
    } else {
      res.status(500).send('Failed to fetch POCO data');
    }
    
  } catch (error) {
    console.error('OAuth error:', error.message);
    res.status(500).send(`Authentication failed: ${error.message}`);
  }
});

app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════════════════════════╗
║                    ESI POCO Data Fetcher                         ║
╠══════════════════════════════════════════════════════════════════╣
║                                                                  ║
║  Open your browser to: http://localhost:${PORT}                    ║
║                                                                  ║
║  Then log in with your EVE character to fetch POCO data.         ║
║  Your character must have Director role in the corporation.      ║
║                                                                  ║
╚══════════════════════════════════════════════════════════════════╝
`);
});
