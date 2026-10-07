function parseTimerText(text) {
  // Format:
  // Bosboger - Cheap manufacturing Low Fees
  // 11 km
  // Reinforced until 2026.03.28 00:37:39
  
  // Or POCO:
  // Customs Office (Gukarla I) [Cherry.]
  // 14.7 AU
  // Reinforced until 2026.04.26 08:58:21
  
  const lines = text.trim().split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  
  const reinforcedLine = lines.find(l => l.startsWith('Reinforced until '));
  if (!reinforcedLine) return null;
  
  const dateStr = reinforcedLine.replace('Reinforced until ', '').trim();
  // dateStr: 2026.03.28 00:37:39 -> 2026-03-28T00:37:39Z
  const isoStr = dateStr.replace(/\./g, '-').replace(' ', 'T') + 'Z';
  const expires = new Date(isoStr);
  
  if (isNaN(expires.getTime())) return null;
  
  const structureLine = lines[0];
  let isPoco = false;
  let structureName = structureLine;
  let system = 'Unknown';
  let corpName = null;

  // Extract Corp Name from e.g. [Cherry.] or [Heretic Army]
  const corpMatch = structureLine.match(/\[(.*?)\]/);
  if (corpMatch) {
    corpName = corpMatch[1].trim();
    // Remove the corp name from the structure string
    structureName = structureName.replace(corpMatch[0], '').trim();
  }

  if (structureName.includes('Customs Office')) {
    isPoco = true;
    // Customs Office (Gukarla I) [Cherry.]
    const planetMatch = structureLine.match(/\((.*?)\)/);
    if (planetMatch) {
      structureName = `${planetMatch[1]} POCO`;
      // Extract system name (remove roman numerals)
      const parts = planetMatch[1].split(' ');
      if (parts.length > 1 && /^[IVXLCDM]+$/.test(parts[parts.length-1])) {
        system = parts.slice(0, -1).join(' ');
      } else {
        system = planetMatch[1];
      }
    }
  } else {
    // Generic structure
    // Bosboger - Cheap manufacturing Low Fees
    const parts = structureLine.split(' - ');
    if (parts.length >= 2) {
      system = parts[0].trim();
      structureName = parts.slice(1).join(' - ').trim();
    }
  }
  
  return {
    structure: structureName,
    system,
    corpName,
    expires: expires.toISOString(),
    isPoco,
    rawDateStr: dateStr
  };
}

module.exports = { parseTimerText };
