// ESI helpers — wraps corp-token.js from the main server
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const path = require('path');
const fs = require('fs');
const axios = require('axios');
const corpToken = require('../server/corp-token');

const STRUCTURES_CACHE = path.join(__dirname, '../server/data/structures_cache.json');
const ESI_BASE = 'https://esi.evetech.net/latest';

// In-memory name cache to avoid hammering ESI for repeated lookups
const nameCache = {};

async function resolveName(type, id) {
  if (!id || id === '0' || id === 0) return null;
  const key = `${type}:${id}`;
  if (nameCache[key] !== undefined) return nameCache[key];

  const paths = {
    character:   `/characters/${id}/`,
    corporation: `/corporations/${id}/`,
    alliance:    `/alliances/${id}/`,
    system:      `/universe/systems/${id}/`,
    planet:      `/universe/planets/${id}/`,
  };

  try {
    const res = await axios.get(`${ESI_BASE}${paths[type]}`);
    // systems return solar_system_name, everything else returns name
    const name = res.data.name || res.data.solar_system_name || null;
    nameCache[key] = name;
    return name;
  } catch {
    nameCache[key] = null;
    return null;
  }
}

// Parse EVE notification YAML-like text fields
function parseNotifText(text) {
  if (!text) return {};
  const result = {};
  for (const line of text.split('\n')) {
    const m = line.match(/^(\w+):\s*(.+)$/);
    if (m) result[m[1]] = m[2].trim();
  }
  return result;
}

// Read the structures cache written by the main server
function getCachedStructures() {
  try {
    const raw = fs.readFileSync(STRUCTURES_CACHE, 'utf8');
    const cache = JSON.parse(raw);
    return Array.isArray(cache.data) ? cache.data : [];
  } catch {
    return [];
  }
}

// Build a map of structure_id -> structure object from cache
function getStructureMap() {
  const map = {};
  for (const s of getCachedStructures()) {
    map[s.structure_id] = s;
  }
  return map;
}

// Fetch notifications for the authorized character of a given corp
async function fetchNotifications(corpId) {
  const info = corpToken.getCorpInfo(corpId);
  if (!info || !info.character_id) return [];

  const token = await corpToken.getAccessToken(corpId);
  try {
    const res = await axios.get(
      `${ESI_BASE}/characters/${info.character_id}/notifications/`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    return res.data || [];
  } catch (err) {
    console.error(`[ESI] notifications error for corp ${corpId}:`, err.message);
    return [];
  }
}

// Fetch a single upwell structure name from ESI (requires corp auth token)
async function fetchStructureName(structureId, corpId) {
  if (!structureId || !corpId) return null;
  try {
    const data = await corpToken.esiGet(`/universe/structures/${structureId}/`, corpId);
    return (data && data.name) ? data.name : null;
  } catch {
    return null;
  }
}

// Fetch fresh structure list for a corp directly from ESI
async function fetchStructures(corpId) {
  try {
    return await corpToken.esiGet(`/corporations/${corpId}/structures/`, corpId);
  } catch (err) {
    console.error(`[ESI] structures error for corp ${corpId}:`, err.message);
    return [];
  }
}

// Get all authorized corps
function getAuthorizedCorps() {
  return corpToken.getAuthorizedCorps();
}

module.exports = { fetchNotifications, fetchStructures, fetchStructureName, getCachedStructures, getStructureMap, getAuthorizedCorps, parseNotifText, resolveName };
