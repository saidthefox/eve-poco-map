import React from 'react';
import './SystemPanel.css';

function SystemPanel({ system, pocoData, diffData, diffMode, onClose }) {
  const secColor = system.security_status >= 0.45 
    ? 'var(--high-sec)' 
    : system.security_status > 0 
      ? 'var(--low-sec)' 
      : 'var(--null-sec)';

  // Build a unified diff planet list when in diff mode
  function renderDiffPocos() {
    if (!diffData) {
      // System has no changes — show normal current data with a note
      return (
        <>
          <div className="diff-no-change">✓ No changes from snapshot</div>
          {renderNormalPocos(pocoData)}
        </>
      );
    }

    const { added = [], removed = [], changed = [], unchanged = [] } = diffData;

    return (
      <div className="poco-data">
        {changed.map((poco, idx) => (
          <div key={`changed-${idx}`} className="poco-item poco-item--changed">
            <div className="poco-planet">
              {poco.planet_name || `Planet ${poco.planet}`}
              <span className="diff-badge diff-badge--changed">changed</span>
            </div>
            <div className="poco-details">
              <div className="poco-row diff-row--old">
                <span className="poco-label">Was</span>
                <span className="poco-value owner">{poco.old_owner}</span>
              </div>
              <div className="poco-row diff-row--new">
                <span className="poco-label">Now</span>
                <span className="poco-value owner">{poco.new_owner}</span>
              </div>
            </div>
          </div>
        ))}
        {added.map((poco, idx) => (
          <div key={`added-${idx}`} className="poco-item poco-item--added">
            <div className="poco-planet">
              {poco.planet_name || `Planet ${poco.planet}`}
              <span className="diff-badge diff-badge--added">new</span>
            </div>
            <div className="poco-details">
              <div className="poco-row diff-row--new">
                <span className="poco-label">Owner</span>
                <span className="poco-value owner">{poco.owner}</span>
              </div>
            </div>
          </div>
        ))}
        {removed.map((poco, idx) => (
          <div key={`removed-${idx}`} className="poco-item poco-item--removed">
            <div className="poco-planet">
              {poco.planet_name || `Planet ${poco.planet}`}
              <span className="diff-badge diff-badge--removed">removed</span>
            </div>
            <div className="poco-details">
              <div className="poco-row diff-row--old">
                <span className="poco-label">Was</span>
                <span className="poco-value owner">{poco.owner}</span>
              </div>
            </div>
          </div>
        ))}
        {unchanged.map((poco, idx) => (
          <div key={`unchanged-${idx}`} className="poco-item poco-item--unchanged">
            <div className="poco-planet">
              {poco.planet_name || `Planet ${poco.planet}`}
            </div>
            <div className="poco-details">
              <div className="poco-row">
                <span className="poco-label">Owner</span>
                <span className="poco-value owner">{poco.owner}</span>
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  function renderNormalPocos(data) {
    if (!data) return (
      <div className="no-poco">
        <p>No POCO data available for this system.</p>
        <p className="hint">Upload your POCO JSON data using the button in the header.</p>
      </div>
    );

    if (!Array.isArray(data)) return null;

    return (
      <div className="poco-data">
        {data.map((poco, idx) => (
          <div key={idx} className="poco-item">
            <div className="poco-planet">
              {poco.planet_name || poco.planetName || `Planet ${poco.planet_id || poco.planetId || idx + 1}`}
            </div>
            <div className="poco-details">
              {poco.owner && (
                <div className="poco-row">
                  <span className="poco-label">Owner</span>
                  <span className="poco-value owner">{poco.owner}</span>
                </div>
              )}
              {poco.tax_rate !== undefined && (
                <div className="poco-row">
                  <span className="poco-label">Tax Rate</span>
                  <span className="poco-value">{(poco.tax_rate * 100).toFixed(1)}%</span>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="system-panel">
      <div className="panel-header">
        <div className="panel-title">
          <h2>{system.name}</h2>
          <span 
            className="panel-sec" 
            style={{ color: secColor }}
          >
            {system.security_status.toFixed(2)}
          </span>
        </div>
        <button className="close-btn" onClick={onClose}>×</button>
      </div>
      
      <div className="panel-content">
        <div className="system-info">
          <div className="info-row">
            <span className="info-label">Region</span>
            <span className="info-value">{system.region_name}</span>
          </div>
          <div className="info-row">
            <span className="info-label">Constellation</span>
            <span className="info-value">{system.constellation_name}</span>
          </div>
          <div className="info-row">
            <span className="info-label">Planets</span>
            <span className="info-value">{system.planets}</span>
          </div>
          <div className="info-row">
            <span className="info-label">Stargates</span>
            <span className="info-value">{system.stargates?.length || 0}</span>
          </div>
        </div>
        
        <div className="poco-section">
          <h3>{diffMode ? 'POCO Changes (snapshot → now)' : 'POCO Data'}</h3>
          {diffMode ? renderDiffPocos() : renderNormalPocos(pocoData)}
        </div>
        
        <div className="panel-footer">
          <a 
            href={`https://evemaps.dotlan.net/system/${system.name}`}
            target="_blank"
            rel="noopener noreferrer"
            className="external-link"
          >
            View on Dotlan ↗
          </a>
          <a 
            href={`https://zkillboard.com/system/${system.id}/`}
            target="_blank"
            rel="noopener noreferrer"
            className="external-link"
          >
            View on zKillboard ↗
          </a>
        </div>
      </div>
    </div>
  );
}

function formatLabel(key) {
  return key
    .replace(/_/g, ' ')
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, str => str.toUpperCase())
    .trim();
}

export default SystemPanel;
