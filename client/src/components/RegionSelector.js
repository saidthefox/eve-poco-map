import React, { useMemo } from 'react';
import './RegionSelector.css';

function RegionSelector({ regions, systems, pocoData, diffData, diffMode, onSelectRegion }) {
  // Calculate stats for each region
  const regionStats = useMemo(() => {
    const stats = {};
    
    regions.forEach(region => {
      const regionSystems = Object.values(systems).filter(s => s.region_id === region.id);
      const highSec = regionSystems.filter(s => s.security_class === 'high').length;
      const lowSec = regionSystems.filter(s => s.security_class === 'low').length;
      const nullSec = regionSystems.filter(s => s.security_class === 'null').length;
      
      // Count actual POCOs in this region
      let pocoCount = 0;
      regionSystems.forEach(system => {
        if (pocoData[system.id]) {
          pocoCount += pocoData[system.id].length;
        }
      });

      // Count diff systems in this region
      let diffCount = 0;
      if (diffData) {
        regionSystems.forEach(system => {
          if (diffData[system.id]) diffCount++;
        });
      }
      
      stats[region.id] = {
        total: regionSystems.length,
        highSec,
        lowSec,
        nullSec,
        pocoCount,
        diffCount,
      };
    });
    
    return stats;
  }, [regions, systems, pocoData, diffData]);

  // Calculate top POCO owners
  const topOwners = useMemo(() => {
    const ownerCounts = {};
    
    Object.values(pocoData).forEach(systemPocos => {
      // Ensure systemPocos is an array
      if (Array.isArray(systemPocos)) {
        systemPocos.forEach(poco => {
          const owner = poco.owner || poco.owner_name || 'Unknown';
          ownerCounts[owner] = (ownerCounts[owner] || 0) + 1;
        });
      }
    });
    
    return Object.entries(ownerCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20); // Top 20 owners
  }, [pocoData]);

  // Group regions by faction
  const groupedRegions = useMemo(() => {
    const amarr = ['Domain', 'Tash-Murkon', 'Kador', 'Kor-Azor', 'Devoid', 'The Bleak Lands', 'Genesis', 'Khanid', 'Aridia'];
    const caldari = ['The Forge', 'Lonetrek', 'The Citadel', 'Black Rise'];
    const gallente = ['Sinq Laison', 'Essence', 'Placid', 'Verge Vendor', 'Everyshore', 'Solitude'];
    const minmatar = ['Heimatar', 'Metropolis', 'Molden Heath', 'Derelik'];
    
    return {
      'Amarr Empire': regions.filter(r => amarr.includes(r.name)).sort((a, b) => a.name.localeCompare(b.name)),
      'Caldari State': regions.filter(r => caldari.includes(r.name)).sort((a, b) => a.name.localeCompare(b.name)),
      'Gallente Federation': regions.filter(r => gallente.includes(r.name)).sort((a, b) => a.name.localeCompare(b.name)),
      'Minmatar Republic': regions.filter(r => minmatar.includes(r.name)).sort((a, b) => a.name.localeCompare(b.name)),
    };
  }, [regions]);

  const factionColors = {
    'Amarr Empire': '#d4a84b',
    'Caldari State': '#4a8bc2',
    'Gallente Federation': '#5cb85c',
    'Minmatar Republic': '#c75050'
  };

  return (
    <div className="region-selector">
      <div className="region-selector-header">
        <h2>Select a Region</h2>
        <p>Click on a region to view its systems and POCO data</p>
      </div>
      
      <div className="faction-grid">
        {Object.entries(groupedRegions).map(([faction, factionRegions]) => (
          <div key={faction} className="faction-group">
            <h3 style={{ color: factionColors[faction] }}>{faction}</h3>
            <div className="region-list">
              {factionRegions.map(region => {
                const stats = regionStats[region.id] || {};
                return (
                  <div
                    key={region.id}
                    className="region-card"
                    onClick={() => onSelectRegion(region)}
                  >
                    <div className="region-card-header">
                      <span className="region-name">{region.name}</span>
                      {diffMode && stats.diffCount > 0 && (
                        <span className="poco-badge diff-region-badge">{stats.diffCount} changed</span>
                      )}
                      {!diffMode && stats.pocoCount > 0 && (
                        <span className="poco-badge">{stats.pocoCount} POCOs</span>
                      )}
                    </div>
                    <div className="region-card-stats">
                      <span className="stat total">{stats.total} systems</span>
                      <div className="sec-breakdown">
                        {stats.highSec > 0 && <span className="high">{stats.highSec}</span>}
                        {stats.lowSec > 0 && <span className="low">{stats.lowSec}</span>}
                        {stats.nullSec > 0 && <span className="null">{stats.nullSec}</span>}
                      </div>
                    </div>
                    <div className="region-bar">
                      <div 
                        className="bar-segment high" 
                        style={{ width: `${(stats.highSec / stats.total) * 100}%` }}
                      />
                      <div 
                        className="bar-segment low" 
                        style={{ width: `${(stats.lowSec / stats.total) * 100}%` }}
                      />
                      <div 
                        className="bar-segment null" 
                        style={{ width: `${(stats.nullSec / stats.total) * 100}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        
        {topOwners.length > 0 && (
          <div className="faction-group owners-group">
            <h3 style={{ color: '#9d7bd8' }}>Top POCO Owners</h3>
            <div className="owner-list">
              {topOwners.map(([owner, count], index) => (
                <div key={owner} className="owner-card">
                  <span className="owner-rank">#{index + 1}</span>
                  <span className="owner-name">{owner}</span>
                  <span className="owner-count">{count}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default RegionSelector;
