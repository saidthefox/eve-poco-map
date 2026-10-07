const fs = require('fs');
const path = require('path');
const axios = require('axios');

const TOKENS_FILE = path.join(__dirname, 'data', 'corp_tokens.json');
const LEGACY_TOKEN_FILE = path.join(__dirname, 'data', 'corp_token.json');
const ESI_BASE = 'https://esi.evetech.net/latest';
const TOKEN_URL = 'https://login.eveonline.com/v2/oauth/token';

// In-memory cache for access tokens, keyed by corp ID
const tokenCache = {};

/**
 * Load all corp tokens from disk.
 * Migrates from legacy single-token file if needed.
 * @returns {Object} keyed by corporation_id
 */
function loadAllTokens() {
  // Try new multi-token file first
  if (fs.existsSync(TOKENS_FILE)) {
    return JSON.parse(fs.readFileSync(TOKENS_FILE, 'utf8'));
  }
  // Migrate legacy single-token file
  if (fs.existsSync(LEGACY_TOKEN_FILE)) {
    const legacy = JSON.parse(fs.readFileSync(LEGACY_TOKEN_FILE, 'utf8'));
    if (legacy && legacy.corporation_id) {
      const tokens = { [legacy.corporation_id]: legacy };
      saveAllTokens(tokens);
      return tokens;
    }
  }
  return {};
}

/**
 * Save all corp tokens to disk
 */
function saveAllTokens(tokens) {
  const dir = path.dirname(TOKENS_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(TOKENS_FILE, JSON.stringify(tokens, null, 2));
}

/**
 * Save a single corp's token (upsert into multi-token store)
 */
function saveToken(tokenData) {
  const tokens = loadAllTokens();
  tokens[tokenData.corporation_id] = tokenData;
  saveAllTokens(tokens);
}

/**
 * Get token data for a specific corp
 */
function getCorpInfo(corpId) {
  const tokens = loadAllTokens();
  return tokens[corpId] || null;
}

/**
 * Check if a specific corp is authorized
 */
function isAuthorized(corpId) {
  if (corpId) {
    const info = getCorpInfo(corpId);
    return !!(info && info.refresh_token);
  }
  // If no corpId, check if any corp is authorized
  return getAuthorizedCorps().length > 0;
}

/**
 * Get list of all authorized corp IDs
 */
function getAuthorizedCorps() {
  const tokens = loadAllTokens();
  return Object.keys(tokens)
    .filter(id => tokens[id] && tokens[id].refresh_token)
    .map(Number);
}

/**
 * Get summary info for all authorized corps
 */
function getAllCorpInfo() {
  const tokens = loadAllTokens();
  return Object.entries(tokens)
    .filter(([, t]) => t && t.refresh_token)
    .map(([id, t]) => ({
      corporation_id: Number(id),
      character_name: t.character_name,
      character_id: t.character_id,
      authorized_at: t.authorized_at,
    }));
}

/**
 * Get a valid access token for a specific corp, refreshing if needed.
 */
async function getAccessToken(corpId) {
  const cacheKey = String(corpId);
  if (tokenCache[cacheKey] && Date.now() < tokenCache[cacheKey].expiresAt) {
    return tokenCache[cacheKey].token;
  }

  const tokenData = getCorpInfo(corpId);
  if (!tokenData || !tokenData.refresh_token) {
    throw new Error(`Corp ${corpId} not authorized. Visit /admin/authorize-corp first.`);
  }

  const clientId = process.env.CORP_ESI_CLIENT_ID;
  const secretKey = process.env.CORP_ESI_SECRET_KEY;

  if (!clientId || !secretKey) {
    throw new Error('CORP_ESI_CLIENT_ID and CORP_ESI_SECRET_KEY must be set.');
  }

  const response = await axios.post(
    TOKEN_URL,
    new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokenData.refresh_token,
    }).toString(),
    {
      auth: { username: clientId, password: secretKey },
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }
  );

  const accessToken = response.data.access_token;
  tokenCache[cacheKey] = {
    token: accessToken,
    expiresAt: Date.now() + (response.data.expires_in - 60) * 1000,
  };

  // Update refresh token on disk if it changed (token rotation)
  if (response.data.refresh_token && response.data.refresh_token !== tokenData.refresh_token) {
    tokenData.refresh_token = response.data.refresh_token;
    saveToken(tokenData);
  }

  return accessToken;
}

/**
 * Make an authenticated GET request to ESI for a specific corp.
 * @param {string} esiPath - Path relative to ESI base
 * @param {number} corpId - Corporation ID to use credentials for
 * @param {object} params - Optional query parameters
 */
async function esiGet(esiPath, corpId, params = {}) {
  const accessToken = await getAccessToken(corpId);

  try {
    const response = await axios.get(`${ESI_BASE}${esiPath}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      params,
    });
    return response.data;
  } catch (error) {
    if (error.response && (error.response.status === 401 || error.response.status === 403)) {
      delete tokenCache[String(corpId)];
      const freshToken = await getAccessToken(corpId);
      const retry = await axios.get(`${ESI_BASE}${esiPath}`, {
        headers: { Authorization: `Bearer ${freshToken}` },
        params,
      });
      return retry.data;
    }
    throw error;
  }
}

module.exports = {
  loadAllTokens,
  saveToken,
  isAuthorized,
  getCorpInfo,
  getAuthorizedCorps,
  getAllCorpInfo,
  getAccessToken,
  esiGet,
};
